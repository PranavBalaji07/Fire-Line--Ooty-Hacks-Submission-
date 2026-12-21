#!/usr/bin/env python
"""Export native interactive curves and a compact SHAP beeswarm sample for Model report v2.

Reads the trained bundle and training table (leaving verbatim train_ignition.py untouched)
and writes reports/model_curves.json and reports/shap_sample.json with NO raw identifiers.
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import joblib
import numpy as np
import shap
import yaml
from sklearn.calibration import calibration_curve
from sklearn.metrics import precision_recall_curve


def main() -> None:
    py_dir = Path(__file__).resolve().parents[1]
    root = py_dir.parent
    cfg = yaml.safe_load((py_dir / "configs" / "train_ignition.yaml").read_text(encoding="utf-8"))

    spec = importlib.util.spec_from_file_location("train_ignition_kit", py_dir / "scripts" / "train_ignition.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    df = mod.load_table(str(py_dir / cfg["data"]["path"])).reset_index(drop=True)
    bundle = joblib.load(py_dir / cfg["output"]["model_path"])
    features: list[str] = list(bundle["features"])
    y_all = df[cfg["data"]["target"]].astype(int).to_numpy()
    blocks = mod.block_ids(df, cfg)
    rng = np.random.default_rng(cfg["seed"])
    test_mask, mode = mod.make_holdout(df, blocks, cfg, rng)

    X_tr, y_tr = df.loc[~test_mask, features], y_all[~test_mask]
    X_te, y_te = df.loc[test_mask, features], y_all[test_mask]

    # Refit holdout model identically to train_ignition.py for honest holdout curves
    m = mod.build_model(cfg, y_tr).fit(X_tr, y_tr)
    p_raw = m.predict_proba(X_te)[:, 1]
    cal = bundle.get("calibrator")
    p_cal = cal.predict(p_raw) if cal is not None else p_raw

    # Calibration curve (10 quantile bins)
    def cal_pts(y_true: np.ndarray, p: np.ndarray) -> list[dict]:
        obs, pred = calibration_curve(y_true, p, n_bins=10, strategy="quantile")
        return [{"pred": round(float(a), 5), "obs": round(float(b), 5)} for a, b in zip(pred, obs)]

    # Downsampled PR curve (~75 evenly spaced points)
    prec, rec, _ = precision_recall_curve(y_te, p_cal)
    step = max(1, len(prec) // 75)
    pr_pts = [{"recall": round(float(rec[i]), 4), "precision": round(float(prec[i]), 4)} for i in range(0, len(prec), step)]
    if pr_pts[-1]["recall"] != round(float(rec[-1]), 4):
        pr_pts.append({"recall": round(float(rec[-1]), 4), "precision": round(float(prec[-1]), 4)})

    # Gain importance
    gains = m.booster_.feature_importance("gain")
    imp = sorted(
        [{"feature": f, "gain": round(float(g), 2)} for f, g in zip(features, gains)],
        key=lambda r: r["gain"],
        reverse=True,
    )

    curves = {
        "source": "synthetic",
        "holdout_mode": mode,
        "base_rate": round(float(np.mean(y_te)), 5),
        "calibration_raw": cal_pts(y_te, p_raw),
        "calibration_cal": cal_pts(y_te, p_cal),
        "pr_curve": pr_pts,
        "feature_importance": imp,
    }

    # Compact SHAP beeswarm sample (240 holdout rows, no x/y/date identifiers)
    n_sample = min(240, len(X_te))
    Xs = X_te.sample(n_sample, random_state=cfg["seed"]).reset_index(drop=True)
    sv = shap.TreeExplainer(m).shap_values(Xs)
    if isinstance(sv, list):
        sv = sv[1]
    sv = np.asarray(sv, dtype=np.float64)

    top_feats = [r["feature"] for r in imp[:9]]
    rows_by_feat = []
    for feat in top_feats:
        col_idx = features.index(feat)
        vals = Xs[feat].to_numpy(dtype=np.float64)
        sh = sv[:, col_idx]
        v_min = float(np.nanpercentile(vals, 2))
        v_max = float(np.nanpercentile(vals, 98))
        span = max(1e-9, v_max - v_min)
        points = []
        for k in range(n_sample):
            vn = 0.5 if np.isnan(vals[k]) else float(np.clip((vals[k] - v_min) / span, 0.0, 1.0))
            points.append([round(float(sh[k]), 4), round(vn, 3)])
        rows_by_feat.append({
            "feature": feat,
            "mean_abs_shap": round(float(np.mean(np.abs(sh))), 4),
            "points": points,
        })
    rows_by_feat.sort(key=lambda r: r["mean_abs_shap"], reverse=True)

    shap_doc = {
        "source": "synthetic",
        "n_rows": n_sample,
        "note": "Each point is [shap_value, normalised_feature_value_0_to_1]. No spatial coordinates or identifiers included.",
        "features": rows_by_feat,
    }

    rep_dir = root / "reports"
    rep_dir.mkdir(parents=True, exist_ok=True)
    (rep_dir / "model_curves.json").write_text(json.dumps(curves, indent=2), encoding="utf-8")
    (rep_dir / "shap_sample.json").write_text(json.dumps(shap_doc), encoding="utf-8")
    print(f"wrote reports/model_curves.json and reports/shap_sample.json ({n_sample} rows, {len(top_feats)} features)")


if __name__ == "__main__":
    main()
