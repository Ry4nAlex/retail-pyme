from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd
from xgboost import XGBRegressor

# Permite importar "app" aunque el script esté dentro de ml-service/experiments
ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_SERVICE_DIR))

from app.forecasting import (
    DEFAULT_PARAMS,
    FEATURES,
    _split_80_20_by_month,
    build_training_frame,
    inventory_backtest,
    prepare_monthly,
)


def load_dataset(path: Path) -> pd.DataFrame:
    suffix = path.suffix.lower()
    if suffix == ".csv":
        return pd.read_csv(path)
    if suffix in {".xlsx", ".xls"}:
        return pd.read_excel(path)
    raise ValueError("Formato no soportado. Use CSV, XLSX o XLS.")


def main():
    parser = argparse.ArgumentParser(
        description="Análisis de sensibilidad de cobertura objetivo: 30, 45 y 60 días."
    )
    parser.add_argument("dataset", type=Path, help="Ruta al dataset final")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("experiments/results/inventory_sensitivity"),
    )
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)

    df = load_dataset(args.dataset)
    print(f"Registros transaccionales: {len(df):,}")

    series, meta, _ = prepare_monthly(df)
    full, _ = build_training_frame(series)
    full = full.sort_values(["m", "prod_code"]).reset_index(drop=True)

    train, test, train_months, test_months = _split_80_20_by_month(
        full, train_ratio=0.80
    )

    print(f"Observaciones supervisadas: {len(full):,}")
    print(f"TRAIN: {len(train):,} observaciones / {len(train_months)} meses")
    print(f"TEST: {len(test):,} observaciones / {len(test_months)} meses")

    model = XGBRegressor(**DEFAULT_PARAMS)
    model.fit(train[FEATURES], train["quantity"])

    rows = []
    details = {}

    for target_days in (30, 45, 60):
        result = inventory_backtest(
            full,
            model,
            meta,
            params={
                "target_coverage_days": target_days,
                "overstock_threshold_days": 75,
            },
        )

        xgb = result["xgboost_policy"]

        row = {
            "target_coverage_days": target_days,
            "service_level_pct": xgb["service_level_pct"],
            "stockout_units": xgb["stockout_units"],
            "stockout_events": xgb["stockout_events"],
            "excess_units": xgb["excess_units"],
            "overstock_units_75d": xgb["overstock_units_75d"],
            "overstock_events_75d": xgb["overstock_events_75d"],
            "total_reorder_units": xgb["total_reorder_units"],
            "avg_month_end_inventory_units": xgb[
                "avg_month_end_inventory_units"
            ],
        }
        rows.append(row)
        details[str(target_days)] = result

    out = pd.DataFrame(rows)

    print()
    print("=" * 90)
    print("SENSIBILIDAD DE COBERTURA OBJETIVO")
    print("=" * 90)
    print(out.to_string(index=False))

    csv_path = args.output_dir / "sensitivity_30_45_60.csv"
    json_path = args.output_dir / "sensitivity_30_45_60.json"

    out.to_csv(csv_path, index=False)
    json_path.write_text(
        json.dumps(details, indent=2, default=str),
        encoding="utf-8",
    )

    print()
    print("Archivos generados:")
    print(f" - {csv_path}")
    print(f" - {json_path}")
    print()
    print("Este script NO modifica forecasting.py ni DEFAULT_PARAMS.")


if __name__ == "__main__":
    main()
