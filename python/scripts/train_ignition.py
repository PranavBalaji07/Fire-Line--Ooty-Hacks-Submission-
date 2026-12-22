#!/usr/bin/env python
"""Train, validate, calibrate and explain the wildfire ignition-probability model.

Usage:  python scripts/train_ignition.py --config configs/train_ignition.yaml
Only the YAML needs editing when the real dataset arrives.
"""
from __future__ import annotations

import argparse
import json
import logging
import warnings
from pathlib import Path

import joblib
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import yaml
from lightgbm import LGBMClassifier
from sklearn.calibration import calibration_curve
from sklearn.impute import SimpleImputer
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    precision_recall_curve,
    roc_auc_score,
)
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

log = logging.getLogger("train_ignition")
warnings.filterwarnings("ignore", category=UserWarning)
warnings.filterwarnings("ignore", category=FutureWarning)


# ----------------------------------------------------------------------------- data
def load_table(path: str) -> pd.DataFrame:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Training table not found: {p}")
    return pd.read_parquet(p) if p.suffix == ".parquet" else pd.read_csv(p)


def select_features(df: pd.DataFrame, cfg: dict) -> list[str]:
    d = cfg["data"]
    if d.get("feature_cols"):
        missing = [c for c in d["feature_cols"] if c not in df.columns]
        if missing:
            raise KeyError(f"feature_cols not in table: {missing}")
        return list(d["feature_cols"])
    excluded = {d["target"], *(d.get("drop_cols") or [])}
    if d.get("time_col"):
        excluded.add(d["time_col"])
    if not d.get("use_coords_as_features", False):
        excluded |= {d["x_col"], d["y_col"]}
    return [c for c in df.columns if c not in excluded and pd.api.types.is_numeric_dtype(df[c])]


def validate_table(df: pd.DataFrame, cfg: dict) -> None:
    d, g = cfg["data"], cfg["grid"]["size"]
    for col in (d["target"], d["x_col"], d["y_col"]):
        if col not in df.columns:
            raise KeyError(f"Required column '{col}' missing. Columns: {list(df.columns)}")
    if not set(pd.unique(df[d["target"]].dropna())) <= {0, 1}:
        raise ValueError("Target must be binary 0/1.")
    if df[d["x_col"]].min() < 0 or df[d["x_col"]].max() >= g or df[d["y_col"]].min() < 0 or df[d["y_col"]].max() >= g:
        raise ValueError(f"x/y must be integer grid indices in [0, {g - 1}].")
    pos = float(df[d["target"]].mean())
    log.info("rows=%d positives=%.3f%%", len(df), 100 * pos)
    if pos == 0 or pos == 1:
        raise ValueError("Target has a single class.")


def block_ids(df: pd.DataFrame, cfg: dict) -> np.ndarray:
    g, nb = cfg["grid"]["size"], cfg["cv"]["n_blocks"]
    bs = int(np.ceil(g / nb))
    d = cfg["data"]
    return (df[d["y_col"]].to_numpy().astype(int) // bs) * nb + (df[d["x_col"]].to_numpy().astype(int) // bs)


def make_holdout(df: pd.DataFrame, blocks: np.ndarray, cfg: dict, rng: np.random.Generator):
    """Return boolean mask of the test set. Temporal = latest rows; spatial = whole blocks."""
    c, d = cfg["cv"], cfg["data"]
    mode = c["holdout"]
    if mode == "auto":
        mode = "temporal" if d.get("time_col") and d["time_col"] in df.columns else "spatial"
    frac = c["holdout_frac"]
    if mode == "temporal":
        order = df[d["time_col"]].rank(pct=True, method="first")
        test = (order > 1 - frac).to_numpy()
    else:
        ub = np.unique(blocks)
        k = max(1, round(frac * len(ub)))
        chosen = rng.choice(ub, size=k, replace=False)
        test = np.isin(blocks, chosen)
    log.info("holdout mode=%s test_rows=%d train_rows=%d", mode, test.sum(), (~test).sum())
    return test, mode


# ----------------------------------------------------------------------------- model
def build_model(cfg: dict, y_train: np.ndarray, extra: dict | None = None) -> LGBMClassifier:
    params = dict(cfg["model"]["params"])
    params.update(extra or {})
    params["random_state"] = cfg["seed"]
    if cfg["model"].get("auto_class_weight", True):
        pos = max(1, int(y_train.sum()))
        params["scale_pos_weight"] = (len(y_train) - pos) / pos
    return LGBMClassifier(**params)


def oof_predict(X, y, groups, cfg, extra=None):
    n_splits = min(cfg["cv"]["n_splits"], len(np.unique(groups)))
    gkf = GroupKFold(n_splits=n_splits)
    oof = np.zeros(len(y))
    for k, (tr, va) in enumerate(gkf.split(X, y, groups)):
        if y[tr].sum() == 0 or y[va].sum() == 0:
            log.warning("fold %d has a single class in train or val", k)
        m = build_model(cfg, y[tr], extra).fit(X.iloc[tr], y[tr])
        oof[va] = m.predict_proba(X.iloc[va])[:, 1]
    return oof


def metrics(y, p) -> dict:
    return {"roc_auc": float(roc_auc_score(y, p)),
            "pr_auc": float(average_precision_score(y, p)),
            "brier": float(brier_score_loss(y, p)),
            "base_rate": float(np.mean(y))}


def bootstrap_ci(y, p, n=500, seed=0) -> dict:
    rng = np.random.default_rng(seed)
    out = {"roc_auc": [], "pr_auc": [], "brier": []}
    idx = np.arange(len(y))
    for _ in range(n):
        s = rng.choice(idx, size=len(idx), replace=True)
        if y[s].min() == y[s].max():
            continue
        m = metrics(y[s], p[s])
        for k, vals in out.items():
            vals.append(m[k])
    return {k: [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))] for k, v in out.items() if v}


def tune(X, y, groups, cfg):
    import optuna
    optuna.logging.set_verbosity(optuna.logging.WARNING)

    def objective(trial):
        extra = {
            "num_leaves": trial.suggest_int("num_leaves", 8, 96),
            "learning_rate": trial.suggest_float("learning_rate", 0.01, 0.2, log=True),
            "min_child_samples": trial.suggest_int("min_child_samples", 10, 200),
            "colsample_bytree": trial.suggest_float("colsample_bytree", 0.5, 1.0),
            "reg_lambda": trial.suggest_float("reg_lambda", 1e-2, 20.0, log=True),
            "n_estimators": trial.suggest_int("n_estimators", 150, 700),
        }
        oof = oof_predict(X, y, groups, cfg, extra)
        return average_precision_score(y, oof)

    study = optuna.create_study(direction="maximize", sampler=optuna.samplers.TPESampler(seed=cfg["seed"]))
    study.optimize(objective, n_trials=cfg["tune"]["n_trials"])
    log.info("best PR-AUC (spatial CV) = %.4f  params=%s", study.best_value, study.best_params)
    return study.best_params


# ----------------------------------------------------------------------------- plots
def save_plots(rep: Path, y, p_raw, p_cal, model, features, X_test, cfg):
    rep.mkdir(parents=True, exist_ok=True)
    fig, ax = plt.subplots(figsize=(5, 5))
    for name, p in (("raw", p_raw), ("calibrated", p_cal)):
        if p is None:
            continue
        fx, fy = calibration_curve(y, p, n_bins=10, strategy="quantile")
        ax.plot(fy, fx, marker="o", label=name)
    ax.plot([0, 1], [0, 1], "k--", lw=0.8)
    ax.set_xlabel("mean predicted probability"); ax.set_ylabel("observed frequency")
    ax.set_title("Reliability (holdout)"); ax.legend()
    fig.tight_layout(); fig.savefig(rep / "calibration.png", dpi=150); plt.close(fig)

    fig, ax = plt.subplots(figsize=(5, 4))
    pr, rc, _ = precision_recall_curve(y, p_cal if p_cal is not None else p_raw)
    ax.plot(rc, pr); ax.axhline(np.mean(y), color="gray", ls="--", lw=0.8)
    ax.set_xlabel("recall"); ax.set_ylabel("precision"); ax.set_title("Precision-recall (holdout)")
    fig.tight_layout(); fig.savefig(rep / "pr_curve.png", dpi=150); plt.close(fig)

    imp = pd.Series(model.booster_.feature_importance("gain"), index=features).sort_values()
    fig, ax = plt.subplots(figsize=(6, max(3, 0.3 * len(imp))))
    imp.plot.barh(ax=ax); ax.set_title("Feature importance (gain)")
    fig.tight_layout(); fig.savefig(rep / "feature_importance.png", dpi=150); plt.close(fig)

    try:
        import shap
        Xs = X_test.sample(min(cfg["shap"]["sample_size"], len(X_test)), random_state=cfg["seed"])
        sv = shap.TreeExplainer(model).shap_values(Xs)
        if isinstance(sv, list):
            sv = sv[1]
        plt.figure()
        shap.summary_plot(sv, Xs, show=False)
        plt.tight_layout(); plt.savefig(rep / "shap_summary.png", dpi=150, bbox_inches="tight"); plt.close()
    except Exception as e:  # noqa: BLE001 — SHAP is optional, never block training
        log.warning("SHAP skipped: %s", e)


# ----------------------------------------------------------------------------- inference helpers
def load_bundle(path: str) -> dict:
    return joblib.load(path)


def predict_proba_calibrated(bundle: dict, df: pd.DataFrame) -> np.ndarray:
    p = bundle["model"].predict_proba(df[bundle["features"]])[:, 1]
    cal = bundle.get("calibrator")
    return cal.predict(p) if cal is not None else p


def predict_risk_map(bundle: dict, stack: np.ndarray, feature_names: list[str]) -> np.ndarray:
    """stack: (Y, X, F) feature cube -> (Y, X) calibrated ignition probability map."""
    Y, Xd, F = stack.shape
    df = pd.DataFrame(stack.reshape(-1, F), columns=feature_names)
    return predict_proba_calibrated(bundle, df).reshape(Y, Xd)


# ----------------------------------------------------------------------------- main
def main(cfg_path: str) -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    cfg = yaml.safe_load(Path(cfg_path).read_text())
    rng = np.random.default_rng(cfg["seed"])
    np.random.seed(cfg["seed"])

    df = load_table(cfg["data"]["path"]).reset_index(drop=True)
    validate_table(df, cfg)
    features = select_features(df, cfg)
    log.info("%d features: %s", len(features), features)
    y_all = df[cfg["data"]["target"]].astype(int).to_numpy()
    blocks = block_ids(df, cfg)

    test_mask, mode = make_holdout(df, blocks, cfg, rng)
    X_tr, y_tr, g_tr = df.loc[~test_mask, features], y_all[~test_mask], blocks[~test_mask]
    X_te, y_te = df.loc[test_mask, features], y_all[test_mask]

    extra = None
    if cfg["tune"]["n_trials"] > 0:
        extra = tune(X_tr, y_tr, g_tr, cfg)

    log.info("running spatial-block CV on training part")
    oof = oof_predict(X_tr, y_tr, g_tr, cfg, extra)
    cv_metrics = metrics(y_tr, oof)
    cv_metrics["ci95"] = {k: v for k, v in bootstrap_ci(y_tr, oof).items() if k != "brier"}
    cv_metrics.pop("brier")  # OOF probabilities are class-weighted and uncalibrated; Brier is only meaningful after calibration
    log.info("spatial CV: %s", {k: round(v, 4) for k, v in cv_metrics.items() if k != "ci95"})

    calibrator = None
    if cfg["calibration"] == "isotonic":
        calibrator = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(oof, y_tr)

    model = build_model(cfg, y_tr, extra).fit(X_tr, y_tr)
    p_raw = model.predict_proba(X_te)[:, 1]
    p_cal = calibrator.predict(p_raw) if calibrator is not None else None
    p_final = p_cal if p_cal is not None else p_raw

    base = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(),
                         LogisticRegression(max_iter=1000, class_weight="balanced"))
    base.fit(X_tr, y_tr)
    p_base = base.predict_proba(X_te)[:, 1]

    results = {
        "holdout_mode": mode,
        "n_features": len(features), "features": features,
        "spatial_cv_oof": cv_metrics,
        "holdout_raw": metrics(y_te, p_raw),
        "holdout_calibrated": metrics(y_te, p_cal) if p_cal is not None else None,
        "holdout_ci95": bootstrap_ci(y_te, p_final),
        "baseline_logreg_holdout": metrics(y_te, p_base),
    }
    rep = Path(cfg["output"]["report_dir"])
    rep.mkdir(parents=True, exist_ok=True)
    (rep / "ignition_metrics.json").write_text(json.dumps(results, indent=2))
    save_plots(rep / "figures", y_te, p_raw, p_cal, model, features, X_te, cfg)

    # refit on ALL data for deployment; calibrator stays from OOF predictions
    final_model = build_model(cfg, y_all, extra).fit(df[features], y_all)
    mp = Path(cfg["output"]["model_path"]); mp.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": final_model, "calibrator": calibrator, "features": features,
                 "config": cfg, "metrics": results}, mp)
    log.info("saved %s | holdout PR-AUC=%.4f ROC-AUC=%.4f Brier=%.4f (baseline PR-AUC=%.4f)",
             mp, metrics(y_te, p_final)["pr_auc"], metrics(y_te, p_final)["roc_auc"],
             metrics(y_te, p_final)["brier"], results["baseline_logreg_holdout"]["pr_auc"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="configs/train_ignition.yaml")
    main(ap.parse_args().config)
