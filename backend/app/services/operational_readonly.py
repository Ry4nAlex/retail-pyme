"""Read-only, bounded summaries. No simulated AI success or mutation."""
from collections import Counter
from app.services.historical_forecast_query import normalize


def simple_tracking_status(message):
    text = normalize(message)
    if not any(x in text for x in ("lista", "cuales", "que reposiciones", "que seguimientos", "muestra")):
        return None
    if any(x in text for x in ("no ", "excepto", "compar", "fecha", "ayer", "hoy", "antes", "despues", "ultim", "sin ")):
        return None
    states = [s for s in ("pendiente", "pospuesto", "recibido", "descartado", "anulado") if s in text]
    return states[0] if len(states) == 1 else None


def tracking_snapshot(records, status=None, degraded=False):
    counts = Counter(r["estado"] for r in records)
    chosen = [r for r in records if status is None or r["estado"] == status]
    lines = ["**Seguimientos registrados (consulta directa)**"]
    if degraded:
        lines.append("La interpretación con IA no está disponible; se muestra un resumen de datos verificados, no una interpretación completa de la consulta.")
    lines.append("Total consultado: " + str(len(records)) + ". " + "; ".join(f"{k}: {v}" for k,v in sorted(counts.items())))
    if status:
        lines.append(f"Estado filtrado: {status}. Coincidencias: {len(chosen)}.")
    for r in chosen[:100]:
        lines.append(f"- {r['producto']} (SKU: {r['sku']}): {r['estado']}; planificadas {r['cantidad_planificada']}; recibidas {r['cantidad_recibida']}.")
    if not chosen:
        lines.append("No hay registros coincidentes.")
    if len(chosen)>100:
        lines.append(f"Se muestran 100 de {len(chosen)} registros; indica el SKU para consultar un producto específico.")
    lines.append("No se modificó el inventario. Gestiona las acciones desde el seguimiento correspondiente.")
    return {"success": True, "model": "consulta_determinista", "response": "\n\n".join(lines), "followups_consulted": len(records), "has_response": True}


def inventory_snapshot(rows):
    counts = Counter(r.get('status') for r in rows)
    return ("**Resumen directo del análisis histórico (IA no disponible)**\n\n"
            f"Productos: {len(rows)}; bajo stock: {counts['bajo_stock']}; sobrestock: {counts['sobre_stock']}. "
            "No se interpretó completamente la consulta. Los resultados no representan stock vigente; puedes consultar un SKU exacto o reintentar más tarde.")
