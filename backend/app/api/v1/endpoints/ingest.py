"""
Carga unificada (onboarding) de RetailPyme.

Con UNA sola acción (1 o 2 archivos) deja TODO el sistema poblado:
  • Productos + Inventario  (tabla products)
  • Ventas + Dashboard      (tablas sales / sale_items -> KPIs, top, categorías, 7 días)
  • Análisis de stock + Predicciones (microservicio XGBoost -> tabla stock_analyses)

Acepta:
  • 1 archivo combinado (Excel con hojas "Productos" y "Ventas"), o
  • 1 archivo de ventas (con o sin columna stock_actual), o
  • 2 archivos: productos + ventas (en cualquier orden / formato CSV o Excel).

Diseño aditivo: NO altera tablas existentes ni rompe los módulos actuales.
"""
import io
import os
import json
import unicodedata
from zipfile import BadZipFile
from datetime import datetime, date, timedelta
from decimal import Decimal

import httpx
import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from sqlalchemy import select, func, delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import get_db
from app.models.models import (
    Product, Category, Sale, SaleItem, StockAnalysis, DatasetUpload, Company,
)
from app.core.security import require_admin
from app.core.config import settings

router = APIRouter(prefix="/ingest", tags=["Carga unificada"])

ALLOWED = {".csv", ".xlsx", ".xls"}
TAX_RATE = Decimal("0.18")

# ── Aliases de columnas (acepta español/inglés, con o sin tildes) ──
PROD_ALIASES = {
    "sku":          ["sku", "codigo", "cod", "id_producto", "product_id", "codigo_producto"],
    "name":         ["nombre", "producto", "name", "product_name", "descripcion", "nombre_producto"],
    "category":     ["categoria", "category", "rubro", "linea"],
    "unit_cost":    ["costo", "costo_unitario", "unit_cost", "precio_costo"],
    "unit_price":   ["precio", "precio_unitario", "precio_venta", "unit_price", "price"],
    "stock":        ["stock_actual", "stock", "existencias", "inventario", "current_stock"],
    "min_stock":    ["stock_minimo", "minimo", "min_stock", "min"],
    "max_stock":    ["stock_maximo", "maximo", "max_stock", "max"],
}
SALE_ALIASES = {
    "date":       ["fecha", "date", "fecha_venta", "dia"],
    "sku":        ["sku", "codigo", "cod", "id_producto", "product_id", "codigo_producto"],
    "name":       ["producto", "nombre", "product_name", "name", "descripcion"],
    "category":   ["categoria", "category", "rubro", "linea"],
    "quantity":   ["cantidad", "qty", "unidades", "quantity", "vendidos"],
    "unit_price": ["precio", "precio_unitario", "unit_price", "price"],
    "stock":      ["stock_actual", "stock", "existencias", "inventario", "current_stock"],
}


def _norm(value) -> str:
    text = str(value).strip().lower()
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    for sep in (" ", "-", ".", "/"):
        text = text.replace(sep, "_")
    while "__" in text:
        text = text.replace("__", "_")
    return text.strip("_")


def _resolve(df: pd.DataFrame, aliases: dict) -> dict:
    lower = {_norm(c): c for c in df.columns}
    found = {}
    for canonical, opts in aliases.items():
        for a in opts:
            if _norm(a) in lower:
                found[canonical] = lower[_norm(a)]
                break
    return found


def _as_int(v, default=0):
    try:
        return default if pd.isna(v) else int(round(float(v)))
    except Exception:
        return default


def _as_float(v, default=0.0):
    try:
        return default if pd.isna(v) else float(v)
    except Exception:
        return default


def _looks_like(df: pd.DataFrame, aliases: dict, required: list) -> bool:
    cols = _resolve(df, aliases)
    return all(r in cols for r in required)


def _read_file(content: bytes, filename: str):
    """Devuelve {'productos': df|None, 'ventas': df|None} con errores claros de lectura."""
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in ALLOWED:
        raise HTTPException(
            400,
            f"Formato de archivo no permitido: '{filename}'. Solo se aceptan archivos CSV, XLS o XLSX.",
        )
    if not content:
        raise HTTPException(400, f"No se pudo leer '{filename}': el archivo está vacío.")

    out = {"productos": None, "ventas": None}
    try:
        if ext == ".csv":
            df = pd.read_csv(io.BytesIO(content))
            _classify_single(df, out)
            return out

        # Excel: un archivo puede contener varias hojas, incluso Productos + Ventas.
        xls = pd.ExcelFile(io.BytesIO(content))
        if len(xls.sheet_names) == 1:
            _classify_single(pd.read_excel(xls, sheet_name=0), out)
            return out

        for sheet in xls.sheet_names:
            s = _norm(sheet)
            df = pd.read_excel(xls, sheet_name=sheet)
            if df.empty:
                continue
            if s in ("productos", "products", "catalogo", "inventario") or \
               (_looks_like(df, PROD_ALIASES, ["sku", "name"]) and not _looks_like(df, SALE_ALIASES, ["date", "quantity"])):
                out["productos"] = df
            elif s in ("ventas", "sales", "historial") or _looks_like(df, SALE_ALIASES, ["date", "quantity"]):
                out["ventas"] = df
        if out["productos"] is None and out["ventas"] is None:
            _classify_single(pd.read_excel(xls, sheet_name=0), out)
        return out
    except HTTPException:
        raise
    except (ValueError, OSError, UnicodeError, BadZipFile, pd.errors.ParserError, pd.errors.EmptyDataError):
        raise HTTPException(
            400,
            f"No se pudo leer el archivo '{filename}'. Verifica que sea un CSV o Excel válido, "
            "que no esté dañado y vuelve a intentarlo.",
        ) from None


def _classify_single(df: pd.DataFrame, out: dict):
    if df is None or df.empty:
        return
    if _looks_like(df, SALE_ALIASES, ["date", "quantity"]):
        out["ventas"] = df            # un archivo de ventas (puede traer stock)
    elif _looks_like(df, PROD_ALIASES, ["sku", "name"]):
        out["productos"] = df


def _build_catalog(prod_df, ventas_std):
    """Catálogo normalizado por SKU. Si no hay hoja de productos, se deriva de ventas."""
    catalog = {}  # sku -> dict
    if prod_df is not None and not prod_df.empty:
        c = _resolve(prod_df, PROD_ALIASES)
        if "sku" not in c or "name" not in c:
            raise HTTPException(400, "La hoja de productos necesita al menos columnas SKU y nombre.")
        for _, row in prod_df.iterrows():
            sku = str(row[c["sku"]]).strip()
            if not sku or sku.lower() == "nan":
                continue
            catalog[sku] = {
                "name": str(row[c["name"]]).strip() or sku,
                "category": str(row[c["category"]]).strip() if "category" in c and pd.notna(row[c["category"]]) else "General",
                "unit_cost": _as_float(row[c["unit_cost"]]) if "unit_cost" in c else 0.0,
                "unit_price": _as_float(row[c["unit_price"]]) if "unit_price" in c else 0.0,
                "stock": _as_int(row[c["stock"]]) if "stock" in c else None,
                "min_stock": _as_int(row[c["min_stock"]]) if "min_stock" in c else None,
                "max_stock": _as_int(row[c["max_stock"]]) if "max_stock" in c else None,
            }

    # Demanda mensual promedio por SKU (para precio/stock derivados)
    dem = (ventas_std.assign(_m=ventas_std["date"].dt.to_period("M"))
                     .groupby(["sku", "_m"])["quantity"].sum()
                     .groupby("sku").mean())

    for sku, g in ventas_std.groupby("sku"):
        sku = str(sku)
        dm = float(dem.get(sku, g["quantity"].sum()))
        if sku not in catalog:
            catalog[sku] = {
                "name": str(g["name"].iloc[0]) if "name" in g and g["name"].notna().any() else sku,
                "category": str(g["category"].iloc[0]) if "category" in g and g["category"].notna().any() else "General",
                "unit_cost": 0.0,
                "unit_price": float(np.nanmean(g["unit_price"])) if "unit_price" in g and g["unit_price"].notna().any() else 0.0,
                "stock": None, "min_stock": None, "max_stock": None,
            }
        info = catalog[sku]
        if not info.get("unit_price"):
            info["unit_price"] = float(np.nanmean(g["unit_price"])) if "unit_price" in g and g["unit_price"].notna().any() else 0.0
        # Si no vino stock, estímalo (≈1.4 meses de demanda) para que inventario/dashboard tengan valor
        if info.get("stock") is None:
            info["stock"] = int(round(dm * 1.4))
            info["_stock_estimado"] = True
        if not info.get("min_stock"):
            info["min_stock"] = int(round(dm * 0.5))
        if not info.get("max_stock"):
            info["max_stock"] = int(round(dm * 3.0))
    return catalog


def _standardize_sales(ventas_df: pd.DataFrame) -> pd.DataFrame:
    c = _resolve(ventas_df, SALE_ALIASES)
    for r in ("date", "sku", "quantity"):
        if r not in c:
            raise HTTPException(
                400,
                "Estructura de archivo incorrecta. La hoja de ventas debe incluir las columnas "
                "fecha, sku (o código de producto) y cantidad. Revisa la plantilla de Ventas.",
            )
    d = pd.DataFrame()
    d["date"] = pd.to_datetime(ventas_df[c["date"]], errors="coerce")
    d["sku"] = ventas_df[c["sku"]].astype(str).str.strip()
    d["quantity"] = pd.to_numeric(ventas_df[c["quantity"]], errors="coerce")
    d["name"] = ventas_df[c["name"]].astype(str) if "name" in c else d["sku"]
    d["category"] = ventas_df[c["category"]].astype(str) if "category" in c else "General"
    d["unit_price"] = pd.to_numeric(ventas_df[c["unit_price"]], errors="coerce") if "unit_price" in c else np.nan
    d = d.dropna(subset=["date", "quantity"])
    d = d[d["quantity"] > 0]
    if d.empty:
        raise HTTPException(400, "Estructura de ventas incorrecta: no hay filas con fecha válida y cantidad mayor a cero. Revisa la plantilla de Ventas.")
    return d


async def _ml_analyze(ventas_std: pd.DataFrame, current_stock: dict, params: dict) -> dict | None:
    """Llama al microservicio XGBoost excluyendo el mes en curso (incompleto)."""
    cur = ventas_std["date"].max().to_period("M")
    complete = ventas_std[ventas_std["date"].dt.to_period("M") != cur] \
        if cur == pd.Timestamp.today().to_period("M") else ventas_std

    payload = complete.rename(columns={
        "date": "fecha", "sku": "product_id", "name": "product_name",
        "category": "category", "quantity": "quantity", "unit_price": "unit_price",
    }).copy()
    payload["fecha"] = payload["fecha"].dt.date.astype(str)
    csv_bytes = payload.to_csv(index=False).encode("utf-8")

    body = {**params, "current_stock": current_stock}
    url = f"{settings.ML_SERVICE_URL.rstrip('/')}/analyze"
    try:
        async with httpx.AsyncClient(timeout=900.0) as client:
            resp = await client.post(
                url,
                files={"file": ("ventas.csv", csv_bytes, "text/csv")},
                data={"params": json.dumps(body)},
            )
        if resp.status_code >= 400:
            return {"_error": f"ML {resp.status_code}: {resp.text[:200]}"}
        return resp.json()
    except httpx.ConnectError:
        return {"_error": f"No se pudo conectar al microservicio ML en {settings.ML_SERVICE_URL}."}
    except Exception as e:  # noqa
        return {"_error": str(e)}


@router.post("/all")
async def ingest_all(
    files: list[UploadFile] = File(...),
    horizon_months: int = Form(3),
    overstock_threshold_days: float = Form(75),
    understock_threshold_days: float = Form(30),
    target_coverage_days: float = Form(45),
    replace_existing: bool = Form(False),
    run_ml: bool = Form(True),
    run_walk_forward: bool = Form(False),
    run_ablation: bool = Form(False),
    run_full_paper_experiment: bool = Form(False),
    db: AsyncSession = Depends(get_db),
    current_user: dict = Depends(require_admin),
):
    """
    Procesa 1 o 2 archivos y deja poblado todo el sistema.
    `replace_existing=True` reemplaza las ventas importadas, conservando el catálogo operativo.
    """
    if not files:
        raise HTTPException(400, "Sube al menos un archivo (ventas, o productos + ventas).")
    if len(files) > 2:
        raise HTTPException(400, "Máximo 2 archivos (productos y ventas).")

    cid = current_user["company_id"]

    # 1) Leer y clasificar archivos
    prod_df = None
    ventas_df = None
    nombres = []
    total_bytes = 0
    for f in files:
        nombres.append(f.filename)
        content = await f.read()
        total_bytes += len(content)
        if len(content) > settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024:
            raise HTTPException(413, f"'{f.filename}' supera {settings.MAX_UPLOAD_SIZE_MB}MB.")
        parsed = _read_file(content, f.filename)
        if parsed["productos"] is not None:
            prod_df = parsed["productos"]
        if parsed["ventas"] is not None:
            ventas_df = parsed["ventas"]

    if ventas_df is None:
        raise HTTPException(
            400,
            "Estructura de archivo incorrecta. No se encontró una hoja o archivo de Ventas "
            "con las columnas requeridas: fecha, sku (o código de producto) y cantidad. "
            "Revisa la plantilla de Ventas; la plantilla de Productos es opcional.",
        )

    ventas_std = _standardize_sales(ventas_df)
    catalog = _build_catalog(prod_df, ventas_std)

    # Serializar importaciones de la misma empresa y comprobar antes de escribir.
    await db.execute(select(Company.id).where(Company.id == cid).with_for_update())
    start = datetime.combine(ventas_std["date"].min().date(), datetime.min.time())
    end = datetime.combine(ventas_std["date"].max().date() + timedelta(days=1), datetime.min.time())
    prior = (await db.execute(select(Sale.id).where(Sale.company_id == cid).limit(1))).scalar_one_or_none()
    overlap = (await db.execute(select(Sale.id).where(
        Sale.company_id == cid, Sale.sale_date >= start, Sale.sale_date < end,
    ).limit(1))).scalar_one_or_none()
    if not replace_existing and overlap is not None:
        raise HTTPException(409, "El periodo coincide con ventas ya registradas. No se importó nada. Usa un archivo consolidado con reemplazo explícito o carga un periodo nuevo sin solapamiento.")
    if prior is not None and not replace_existing and run_ml:
        raise HTTPException(409, "Para generar un nuevo análisis con todo el historial, carga un archivo consolidado y marca Reemplazar carga anterior. Para agregar solo un periodo nuevo, desmarca Ejecutar análisis ML.")
    if replace_existing:
        bounds = (await db.execute(select(func.min(Sale.sale_date), func.max(Sale.sale_date)).where(
            Sale.company_id == cid, Sale.dataset_upload_id.is_not(None),
        ))).one()
        if bounds[0] is not None and (start.date() > bounds[0].date() or end.date() <= bounds[1].date()):
            raise HTTPException(409, "El archivo de reemplazo debe cubrir el periodo histórico importado existente. No se modificaron datos.")
        manual_overlap = (await db.execute(select(Sale.id).where(
            Sale.company_id == cid, Sale.dataset_upload_id.is_(None),
            Sale.sale_date >= start, Sale.sale_date < end,
        ).limit(1))).scalar_one_or_none()
        if manual_overlap is not None:
            raise HTTPException(409, "El periodo contiene ventas sin carga asociada. Se bloqueó el reemplazo para proteger esos registros.")

    nombre_carga = " + ".join([x for x in nombres if x])[:255]

    dataset_upload = DatasetUpload(
        company_id=cid,
        uploaded_by=current_user["user_id"],
        filename=nombre_carga,
        original_name=nombre_carga,
        file_path="unified_ingest",
        file_size=total_bytes,
        rows_total=len(ventas_df),
        rows_valid=len(ventas_std),
        rows_invalid=max(len(ventas_df) - len(ventas_std), 0),
        dataset_type="sales_history",
        status="ready",
        date_from=ventas_std["date"].min().date(),
        date_to=ventas_std["date"].max().date(),
        processed_at=datetime.utcnow(),
    )

    db.add(dataset_upload)
    await db.flush()

    # 2) (Opcional) reemplazar la carga operativa anterior
    if replace_existing:
        # Eliminar primero las líneas de venta pertenecientes
        # a comprobantes de la empresa.
        company_sale_ids = (
            select(Sale.id)
            .where(Sale.company_id == cid, Sale.dataset_upload_id.is_not(None))
        )

        await db.execute(
            delete(SaleItem)
            .where(SaleItem.sale_id.in_(company_sale_ids))
        )

        # Luego eliminar los comprobantes de la empresa.
        await db.execute(
            delete(Sale)
            .where(Sale.company_id == cid, Sale.dataset_upload_id.is_not(None))
        )

        # Conservar productos y seguimientos, incluso si no aparecen en la nueva carga.
        await db.flush()

    # 3) Upsert de categorías
    cats = {}  # nombre_norm -> Category
    rows = (await db.execute(select(Category).where(Category.company_id == cid))).scalars().all()
    for c in rows:
        cats[_norm(c.name)] = c

    async def _get_cat(name: str):
        key = _norm(name or "General")
        if key in cats:
            return cats[key]
        cat = Category(company_id=cid, name=(name or "General").strip(), active=True)
        db.add(cat)
        await db.flush()
        cats[key] = cat
        return cat

    # 4) Upsert de productos
    prod_by_sku = {}
    existing_prod = (await db.execute(select(Product).where(Product.company_id == cid))).scalars().all()
    existing_by_sku = {p.sku: p for p in existing_prod}
    prod_created = prod_updated = 0
    for sku, info in catalog.items():
        cat = await _get_cat(info["category"])
        if sku in existing_by_sku:
            p = existing_by_sku[sku]
            p.name = info["name"]
            p.category_id = cat.id
            p.unit_cost = info["unit_cost"]
            p.unit_price = info["unit_price"]
            # El archivo histórico no es un ajuste del inventario operativo.
            # Conservar stock, límites y estado activo existentes.
            prod_updated += 1
        else:
            p = Product(
                company_id=cid, sku=sku, name=info["name"], category_id=cat.id,
                unit_cost=info["unit_cost"], unit_price=info["unit_price"],
                stock=int(info["stock"]), min_stock=int(info["min_stock"]),
                max_stock=int(info["max_stock"]), unit="unit", active=True,
            )
            db.add(p)
            prod_created += 1
        prod_by_sku[sku] = p
    await db.flush()

    # 5) Insertar ventas (una venta por fecha; ítems por producto) -> enciende Dashboard
    # El contador por cantidad puede reutilizar números tras eliminaciones.
    existing_numbers = (await db.scalars(select(Sale.sale_number).where(Sale.company_id == cid))).all()
    base_n = max((int(str(x).rsplit("-", 1)[-1]) for x in existing_numbers if str(x).rsplit("-", 1)[-1].isdigit()), default=0)
    sales_created = items_created = 0
    n = base_n
    skus_validos = set(prod_by_sku.keys())

    # precio de venta efectivo por línea (usa el del archivo o el del catálogo)
    grouped = ventas_std.groupby(ventas_std["date"].dt.date)
    nuevas_sales, nuevos_items = [], []
    for dia, g in grouped:
        sub = Decimal("0")
        items = []
        for _, r in g.iterrows():
            sku = str(r["sku"])
            if sku not in skus_validos:
                continue
            prod = prod_by_sku[sku]
            qty = int(r["quantity"])
            price = r["unit_price"]
            if pd.isna(price) or float(price) <= 0:
                price = float(prod.unit_price or 0)
            price = Decimal(str(round(float(price), 2)))
            line = price * qty
            sub += line
            items.append((prod.id, qty, price, line))
        if not items:
            continue
        n += 1
        tax = (sub * TAX_RATE).quantize(Decimal("0.01"))
        sale = Sale(
            company_id=cid,
            customer_id=None,
            dataset_upload_id=dataset_upload.id,
            sale_number=f"S-{dia.year}{dia.month:02d}-{n:05d}",
            sale_date=datetime.combine(dia, datetime.min.time()),
            subtotal=sub, tax=tax, total=sub + tax,
            payment_method="cash", status="completed",
            notes=f"Carga unificada {datetime.utcnow():%Y-%m-%d}",
        )
        nuevas_sales.append(sale)
        for (pid, qty, price, line) in items:
            nuevos_items.append((sale, SaleItem(
                product_id=pid, quantity=qty, unit_price=price,
                discount=Decimal("0"), subtotal=line,
            )))
        sales_created += 1
        items_created += len(items)

    db.add_all(nuevas_sales)
    await db.flush()
    for sale, item in nuevos_items:
        item.sale_id = sale.id
        db.add(item)
    await db.flush()

    # 6) Análisis ML (XGBoost) -> enciende Análisis de stock + Predicciones
    ml_summary = None
    ml_error = None
    analysis_id = None
    if run_ml:
        current_stock = {sku: int(product.stock or 0) for sku, product in prod_by_sku.items()}
        params = {
            "horizon_months": horizon_months,
            "overstock_threshold_days": overstock_threshold_days,
            "understock_threshold_days": understock_threshold_days,
            "target_coverage_days": target_coverage_days,
            "run_walk_forward": run_walk_forward,
            "run_ablation": run_ablation,
            "run_full_paper_experiment": run_full_paper_experiment,
        }
        out = await _ml_analyze(ventas_std, current_stock, params)
        if out and "_error" not in out:
            s = out.get("summary", {})
            rec = StockAnalysis(
                company_id=cid, created_by=current_user["user_id"], dataset_id=None,
                source_filename=" + ".join([x for x in nombres if x]) or "carga_unificada",
                horizon_months=horizon_months,
                total_products=s.get("total_products", 0),
                overstock_count=s.get("overstock_count", 0),
                understock_count=s.get("understock_count", 0),
                healthy_count=s.get("healthy_count", 0),
                excess_value=s.get("total_excess_value", 0),
                metrics=out.get("metrics", {}),
                result=out,
            )
            db.add(rec)
            await db.flush()
            await db.refresh(rec)
            analysis_id = str(rec.id)
            ml_summary = {**s, "metrics": out.get("metrics", {})}
        elif out:
            ml_error = out.get("_error")

    return {
        "ok": True,
        "archivos": nombres,
        "productos": {"creados": prod_created, "actualizados": prod_updated, "total": len(catalog)},
        "ventas": {"comprobantes": sales_created, "lineas": items_created,
                   "rango": [ventas_std["date"].min().date().isoformat(),
                             ventas_std["date"].max().date().isoformat()]},
        "ml": ml_summary,
        "ml_error": ml_error,
        "analysis_id": analysis_id,
        "mensaje": "Carga completada. Revisa el Panel, Inventario, Ventas y Predicciones.",
    }
