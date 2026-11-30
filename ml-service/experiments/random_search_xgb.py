from __future__ import annotations

import argparse
import itertools
import json
import random
import sys
from pathlib import Path

# Permite importar app.forecasting aunque este archivo esté dentro de ml-service/experiments
THIS_DIR = Path(__file__).resolve().parent
ML_SERVICE_DIR = THIS_DIR.parent
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

import numpy as np
import pandas as pd
from xgboost import XGBRegressor

from app.forecasting import (
    DEFAULT_PARAMS,
    FEATURES,
    _regression_metrics,
    _split_80_20_by_month,
    _walk_forward_evaluation,
    build_training_frame,
    prepare_monthly,
)

SEARCH_SPACE = {
    "n_estimators": [200, 300, 400],
    "max_depth": [2, 3, 4],
    "learning_rate": [0.02, 0.03, 0.05],
    "min_child_weight": [1, 3, 5],
    "subsample": [0.8, 1.0],
    "colsample_bytree": [0.8, 0.9, 1.0],
    "reg_alpha": [0.0, 0.1],
    "reg_lambda": [1.0, 3.0, 5.0],
}

FIXED_PARAMS = {
    "objective": "reg:squarederror",
    "random_state": 42,
    "n_jobs": 2,
}


def load_dataset(path: Path) -> pd.DataFrame:
    suffix = path.suffix.lower()
    if suffix == ".csv":
        return pd.read_csv(path)
    if suffix in {".xlsx", ".xls"}:
        return pd.read_excel(path)
    raise ValueError(f"Formato no soportado: {suffix}. Use CSV/XLSX/XLS.")


def candidate_grid() -> list[dict]:
    keys = list(SEARCH_SPACE)
    values = [SEARCH_SPACE[k] for k in keys]
    return [
        {**dict(zip(keys, vals)), **FIXED_PARAMS}
        for vals in itertools.product(*values)
    ]


def config_signature(cfg: dict) -> tuple:
    return tuple(cfg[k] for k in SEARCH_SPACE)


def current_config() -> dict:
    return {
        "n_estimators": DEFAULT_PARAMS["n_estimators"],
        "max_depth": DEFAULT_PARAMS["max_depth"],
        "learning_rate": DEFAULT_PARAMS["learning_rate"],
        "min_child_weight": DEFAULT_PARAMS["min_child_weight"],
        "subsample": DEFAULT_PARAMS["subsample"],
        "colsample_bytree": DEFAULT_PARAMS["colsample_bytree"],
        "reg_alpha": DEFAULT_PARAMS["reg_alpha"],
        "reg_lambda": DEFAULT_PARAMS["reg_lambda"],
        **FIXED_PARAMS,
    }


def choose_candidates(n_trials: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    all_cfg = candidate_grid()
    current = current_config()
    current_sig = config_signature(current)
    others = [c for c in all_cfg if config_signature(c) != current_sig]
    if n_trials < 1:
        raise ValueError("n_trials debe ser >= 1")
    sample_n = min(max(0, n_trials - 1), len(others))
    sampled = rng.sample(others, sample_n)
    return [current, *sampled]


def main():
    parser = argparse.ArgumentParser(
        description="Random Search temporal para XGBoost sin tocar el TEST final durante la selección."
    )
    parser.add_argument("dataset", type=Path, help="Ruta al CSV/XLSX/XLS final")
    parser.add_argument("--trials", type=int, default=30, help="Número total de configuraciones, incluida la actual")
    parser.add_argument("--seed", type=int, default=42, help="Semilla del muestreo de configuraciones")
    parser.add_argument("--min-train-months", type=int, default=24, help="Ventana mínima del walk-forward")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("experiments/results/hyperparam_search"),
        help="Carpeta de salida",
    )
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)

    print("=" * 72)
    print("RANDOM SEARCH TEMPORAL - XGBOOST")
    print("=" * 72)
    print(f"Dataset: {args.dataset}")
    print(f"Trials: {args.trials}")
    print(f"Seed: {args.seed}")

    df = load_dataset(args.dataset)
    print(f"Registros transaccionales leídos: {len(df):,}")

    series, _, _ = prepare_monthly(df)
    full, _ = build_training_frame(series)
    full = full.sort_values(["m", "prod_code"]).reset_index(drop=True)

    train, test, train_months, test_months = _split_80_20_by_month(full, train_ratio=0.80)

    print(f"Observaciones supervisadas: {len(full):,}")
    print(f"TRAIN: {len(train):,} observaciones / {len(train_months)} meses")
    print(f"TEST FINAL AISLADO: {len(test):,} observaciones / {len(test_months)} meses")
    print(f"Walk-forward SOLO sobre TRAIN: mínimo {args.min_train_months} meses")
    print()

    candidates = choose_candidates(args.trials, args.seed)
    current_sig = config_signature(current_config())

    rows = []
    detailed = []

    for i, cfg in enumerate(candidates, start=1):
        label = "CURRENT" if config_signature(cfg) == current_sig else f"TRIAL_{i:02d}"
        print(f"[{i:02d}/{len(candidates):02d}] {label}: {cfg}")

        wf = _walk_forward_evaluation(
            train,
            params=cfg,
            min_train_months=args.min_train_months,
        )

        summary = wf.get("summary") or {}
        xgb = summary.get("xgboost") or {}

        row = {
            "trial": i,
            "label": label,
            **{k: cfg[k] for k in SEARCH_SPACE},
            "n_folds": wf.get("n_folds"),
            "r2_mean": (xgb.get("r2") or {}).get("mean"),
            "r2_std": (xgb.get("r2") or {}).get("std"),
            "mae_mean": (xgb.get("mae") or {}).get("mean"),
            "mae_std": (xgb.get("mae") or {}).get("std"),
            "rmse_mean": (xgb.get("rmse") or {}).get("mean"),
            "rmse_std": (xgb.get("rmse") or {}).get("std"),
            "wape_mean": (xgb.get("wape") or {}).get("mean"),
            "wape_std": (xgb.get("wape") or {}).get("std"),
        }
        rows.append(row)
        detailed.append({"label": label, "params": cfg, "walk_forward": wf})

    results = pd.DataFrame(rows)
    results = results.sort_values(
        ["wape_mean", "rmse_mean", "mae_mean"],
        ascending=[True, True, True],
        na_position="last",
    ).reset_index(drop=True)
    results.insert(0, "rank", np.arange(1, len(results) + 1))

    csv_path = args.output_dir / "random_search_results.csv"
    json_path = args.output_dir / "random_search_details.json"
    results.to_csv(csv_path, index=False)
    json_path.write_text(json.dumps(detailed, indent=2, default=str), encoding="utf-8")

    best = results.iloc[0].to_dict()
    best_params = {k: best[k] for k in SEARCH_SPACE}
    best_params.update(FIXED_PARAMS)

    print()
    print("=" * 72)
    print("TOP 5 SEGÚN WAPE PROMEDIO WALK-FORWARD")
    print("=" * 72)
    cols = [
        "rank", "label", "wape_mean", "wape_std", "rmse_mean",
        "r2_mean", "n_estimators", "max_depth", "learning_rate",
        "min_child_weight", "subsample", "colsample_bytree",
        "reg_alpha", "reg_lambda"
    ]
    print(results[cols].head(5).to_string(index=False))

    current_row = results[results["label"] == "CURRENT"].iloc[0]
    print()
    print("CONFIGURACIÓN ACTUAL:")
    print(current_row[cols].to_string())

    print()
    print("MEJOR CONFIGURACIÓN SEGÚN TRAIN/WALK-FORWARD:")
    print(best_params)

    # Solo después de seleccionar por TRAIN se evalúa TEST una vez.
    model = XGBRegressor(**best_params)
    model.fit(train[FEATURES], train["quantity"])
    test_pred = np.clip(model.predict(test[FEATURES]), 0, None)
    test_metrics = _regression_metrics(test["quantity"].values, test_pred)

    final = {
        "selection_protocol": {
            "n_trials": len(candidates),
            "seed": args.seed,
            "criterion_primary": "mean WAPE on walk-forward over TRAIN only",
            "criterion_secondary": "mean RMSE",
            "min_train_months": args.min_train_months,
            "n_train_months": len(train_months),
            "n_test_months": len(test_months),
            "test_used_during_selection": False,
        },
        "best_params": best_params,
        "best_walk_forward": {
            "r2_mean": best["r2_mean"],
            "r2_std": best["r2_std"],
            "mae_mean": best["mae_mean"],
            "mae_std": best["mae_std"],
            "rmse_mean": best["rmse_mean"],
            "rmse_std": best["rmse_std"],
            "wape_mean": best["wape_mean"],
            "wape_std": best["wape_std"],
        },
        "final_test_once": test_metrics,
        "current_params_reference": current_config(),
        "current_walk_forward_reference": current_row.to_dict(),
    }

    final_path = args.output_dir / "selection_summary.json"
    final_path.write_text(json.dumps(final, indent=2, default=str), encoding="utf-8")

    print()
    print("TEST FINAL (ejecutado una sola vez tras seleccionar por TRAIN):")
    print(json.dumps(test_metrics, indent=2))
    print()
    print("Archivos generados:")
    print(f" - {csv_path}")
    print(f" - {json_path}")
    print(f" - {final_path}")
    print()
    print("IMPORTANTE: este script NO modifica forecasting.py ni DEFAULT_PARAMS.")


if __name__ == "__main__":
    main()
