#!/usr/bin/env python
"""Fit and compare pairwise fire-spread models on core_reference/historical_transitions.csv.

Compares:
  1. Logistic regression (standardized features), drop-missing vs median-imputed moisture
  2. LightGBM classifier comparison (same GroupKFold by scenario_id)

Exports data/export/spread_model.json (always keeps logistic if within noise for interpretability)
and reports/blackout/spread_model_report.json.
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path
from typing import Any

import numpy as np
import yaml
from lightgbm import LGBMClassifier
from scipy.special import expit
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    log_loss,
    roc_auc_score,
)
from sklearn.model_selection import GroupKFold

PY_ROOT = Path(__file__).resolve().parent.parent
if str(PY_ROOT) not in sys.path:
    sys.path.insert(0, str(PY_ROOT))

from fireline_data.blackout.clean import clean_historical_transitions
from fireline_data.blackout.ingest import load_blackout_raw

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("fit_spread_model")

FEATURES = ["fuel_density", "moisture", "slope_deg", "wind_toward_target_ms", "distance_m"]


def _cv_eval_logistic(
    X: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    n_splits: int = 5,
) -> dict[str, Any]:
    gkf = GroupKFold(n_splits=n_splits)
    oof = np.zeros(len(y), dtype=np.float64)
    fold_aucs: list[float] = []
    for tr, va in gkf.split(X, y, groups):
        mu = X[tr].mean(axis=0)
        sd = np.where(X[tr].std(axis=0) > 1e-12, X[tr].std(axis=0), 1.0)
        lr = LogisticRegression(C=1.0, max_iter=1000)
        lr.fit((X[tr] - mu) / sd, y[tr])
        p = lr.predict_proba((X[va] - mu) / sd)[:, 1]
        oof[va] = p
        fold_aucs.append(float(roc_auc_score(y[va], p)))
    return {
        "roc_auc": round(float(roc_auc_score(y, oof)), 4),
        "pr_auc": round(float(average_precision_score(y, oof)), 4),
        "brier": round(float(brier_score_loss(y, oof)), 4),
        "log_loss": round(float(log_loss(y, np.clip(oof, 1e-6, 1 - 1e-6))), 4),
        "fold_auc_mean": round(float(np.mean(fold_aucs)), 4),
        "fold_auc_std": round(float(np.std(fold_aucs)), 4),
    }


def _cv_eval_lgbm(
    X: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    seed: int = 42,
    n_splits: int = 5,
) -> dict[str, Any]:
    gkf = GroupKFold(n_splits=n_splits)
    oof = np.zeros(len(y), dtype=np.float64)
    fold_aucs: list[float] = []
    for tr, va in gkf.split(X, y, groups):
        clf = LGBMClassifier(
            n_estimators=180,
            learning_rate=0.05,
            num_leaves=15,
            min_child_samples=40,
            subsample=0.8,
            colsample_bytree=0.8,
            random_state=seed,
            verbose=-1,
        )
        clf.fit(X[tr], y[tr])
        p = clf.predict_proba(X[va])[:, 1]
        oof[va] = p
        fold_aucs.append(float(roc_auc_score(y[va], p)))
    return {
        "roc_auc": round(float(roc_auc_score(y, oof)), 4),
        "pr_auc": round(float(average_precision_score(y, oof)), 4),
        "brier": round(float(brier_score_loss(y, oof)), 4),
        "log_loss": round(float(log_loss(y, np.clip(oof, 1e-6, 1 - 1e-6))), 4),
        "fold_auc_mean": round(float(np.mean(fold_aucs)), 4),
        "fold_auc_std": round(float(np.std(fold_aucs)), 4),
    }


def _bootstrap_ci_logistic(
    X_std: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    n_boot: int = 200,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    uniq = np.unique(groups)
    grp_rows = {g: np.flatnonzero(groups == g) for g in uniq}
    coefs = np.zeros((n_boot, X_std.shape[1] + 1), dtype=np.float64)
    for b in range(n_boot):
        pick = rng.choice(uniq, size=len(uniq), replace=True)
        idx = np.concatenate([grp_rows[g] for g in pick])
        lr = LogisticRegression(C=1.0, max_iter=500)
        lr.fit(X_std[idx], y[idx])
        coefs[b, 0] = lr.intercept_[0]
        coefs[b, 1:] = lr.coef_[0]
    lo = np.percentile(coefs, 2.5, axis=0)
    hi = np.percentile(coefs, 97.5, axis=0)
    return coefs.mean(axis=0), lo, hi


def main() -> None:
    parser = argparse.ArgumentParser(description="Fit Blackout logistic spread model.")
    parser.add_argument("--config", type=Path, default=Path("python/configs/blackout.yaml"))
    args = parser.parse_args()

    cfg = yaml.safe_load(args.config.read_text(encoding="utf-8"))
    raw = load_blackout_raw(Path(cfg["raw_dir"]))
    hist_imp, st = clean_historical_transitions(raw.historical_transitions, cfg.get("cleaning"))

    y_imp = hist_imp["ignited_next_step"].astype(int).to_numpy()
    X_imp = hist_imp[FEATURES].astype(float).to_numpy()
    g_imp = hist_imp["scenario_id"].to_numpy()

    # Drop-missing moisture variant comparison
    mask_complete = ~hist_imp["moisture_imputed"].to_numpy()
    X_drop = X_imp[mask_complete]
    y_drop = y_imp[mask_complete]
    g_drop = g_imp[mask_complete]

    seed = int(cfg["seed"])
    cv_log_imp = _cv_eval_logistic(X_imp, y_imp, g_imp, n_splits=5)
    cv_log_drop = _cv_eval_logistic(X_drop, y_drop, g_drop, n_splits=5)
    cv_lgbm_imp = _cv_eval_lgbm(X_imp, y_imp, g_imp, seed=seed, n_splits=5)

    # Fit final standardized logistic model on deduplicated + imputed transitions
    mu = X_imp.mean(axis=0)
    sd = np.where(X_imp.std(axis=0) > 1e-12, X_imp.std(axis=0), 1.0)
    X_std = (X_imp - mu) / sd
    lr = LogisticRegression(C=1.0, max_iter=1000)
    lr.fit(X_std, y_imp)
    _, ci_lo, ci_hi = _bootstrap_ci_logistic(X_std, y_imp, g_imp, n_boot=200, seed=seed)

    # Equivalent raw-feature coefficients: logit = b0_raw + sum(b_raw_i * x_i)
    coef_std = lr.coef_[0]
    intercept_std = float(lr.intercept_[0])
    coef_raw = coef_std / sd
    intercept_raw = float(intercept_std - np.sum(coef_std * mu / sd))

    # Sanity check: mean-feature probability and exact match between std and raw forms
    p_mean_std = float(expit(intercept_std))
    p_mean_raw = float(expit(intercept_raw + np.dot(coef_raw, mu)))
    assert abs(p_mean_std - p_mean_raw) < 1e-9

    # Select logistic if within 0.005 AUC of LightGBM (interpretability + exact analytic form)
    selected = "lgbm" if (cv_lgbm_imp["roc_auc"] - cv_log_imp["roc_auc"]) > 0.005 else "logistic"
    hist_hash = [h for h in raw.hashes if "historical_transitions" in h["name"]]

    export_doc = {
        "schema_version": 1,
        "source": "benchmark",
        "model_type": "logistic",
        "selected_model": selected,
        "selection_note": (
            f"Logistic CV AUC {cv_log_imp['roc_auc']} vs LightGBM {cv_lgbm_imp['roc_auc']}; "
            "logistic kept for closed-form speed & interpretability."
            if selected == "logistic"
            else f"LightGBM outperformed logistic by >0.005 AUC ({cv_lgbm_imp['roc_auc']} vs {cv_log_imp['roc_auc']})."
        ),
        "generated_at": str(cfg["generated_at"]),
        "inputs": hist_hash,
        "n_rows": len(hist_imp),
        "n_scenarios": int(hist_imp["scenario_id"].nunique()),
        "positive_rate": round(float(y_imp.mean()), 4),
        "sign_convention": {
            "slope_deg": "atan((z_neighbour - z_source) / distance_m) in degrees; positive = uphill toward target",
            "wind_toward_target_ms": "speed_ms * cos(angle between wind_toward vector and neighbour vector); wind_toward = (wind_from_deg + 180) mod 360 in north-up data frame (sin, cos)",
            "distance_m": "100.0 cardinal, 141.42 diagonal",
        },
        "features": FEATURES,
        "means": [round(float(v), 6) for v in mu],
        "stds": [round(float(v), 6) for v in sd],
        "intercept_std": round(intercept_std, 6),
        "coef_std": [round(float(v), 6) for v in coef_std],
        "intercept_std_ci95": [round(float(ci_lo[0]), 6), round(float(ci_hi[0]), 6)],
        "coef_std_ci95": [
            [round(float(ci_lo[i + 1]), 6), round(float(ci_hi[i + 1]), 6)]
            for i in range(len(FEATURES))
        ],
        "intercept_raw": round(intercept_raw, 6),
        "coef_raw": [round(float(v), 6) for v in coef_raw],
        "p_at_mean": round(p_mean_std, 4),
        "cv_metrics": {
            "logistic_imputed_moisture": cv_log_imp,
            "logistic_dropped_moisture": cv_log_drop,
            "lgbm_imputed_moisture": cv_lgbm_imp,
            "n_rows_dropped_variant": len(X_drop),
            "n_missing_moisture_imputed": int(st.details["missing_moisture_deduped"]),
        },
    }

    export_dir = Path(cfg["export_dir"])
    report_dir = Path(cfg["report_dir"])
    export_dir.mkdir(parents=True, exist_ok=True)
    report_dir.mkdir(parents=True, exist_ok=True)

    (export_dir / "spread_model.json").write_text(
        json.dumps(export_doc, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    (report_dir / "spread_model_report.json").write_text(
        json.dumps(export_doc, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )

    log.info("Logistic CV (imputed): AUC=%.4f PR=%.4f Brier=%.4f LL=%.4f", cv_log_imp["roc_auc"], cv_log_imp["pr_auc"], cv_log_imp["brier"], cv_log_imp["log_loss"])
    log.info("Logistic CV (dropped): AUC=%.4f PR=%.4f Brier=%.4f LL=%.4f (n=%d)", cv_log_drop["roc_auc"], cv_log_drop["pr_auc"], cv_log_drop["brier"], cv_log_drop["log_loss"], len(X_drop))
    log.info("LightGBM CV (imputed): AUC=%.4f PR=%.4f Brier=%.4f LL=%.4f", cv_lgbm_imp["roc_auc"], cv_lgbm_imp["pr_auc"], cv_lgbm_imp["brier"], cv_lgbm_imp["log_loss"])
    log.info("Intercept (std)=%.4f [%.4f, %.4f] p_at_mean=%.4f", intercept_std, ci_lo[0], ci_hi[0], p_mean_std)
    for i, name in enumerate(FEATURES):
        log.info("  %-24s coef_std=%+.4f [%.4f, %.4f] coef_raw=%+.6f", name, coef_std[i], ci_lo[i + 1], ci_hi[i + 1], coef_raw[i])


if __name__ == "__main__":
    main()
