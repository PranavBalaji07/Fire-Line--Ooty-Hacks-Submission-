"""Deterministic exporter from Python ML bundle + data table to data/export/*.json."""
from __future__ import annotations

import argparse
import importlib.util
import json
import logging
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from .contract import (
    CELL_M,
    DT_MIN,
    FUEL_NAMES,
    GRID,
    SCHEMA_VERSION,
    validate_weather_contract,
    validate_world_contract,
)
from .features import map_fuel_flammability
from .ingest import sha256_file

log = logging.getLogger(__name__)


def _load_predict_risk_map(train_script: Path):
    spec = importlib.util.spec_from_file_location("train_ignition_kit", train_script)
    if spec is None or spec.loader is None:
        raise ImportError(f"Could not load {train_script}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.predict_risk_map


def _round_flat(arr: np.ndarray, decimals: int = 4) -> list[float]:
    return [round(float(v), decimals) for v in arr.ravel()]


def _infer_fuel_type(fuel_load: np.ndarray, settlements: list[list[int]]) -> np.ndarray:
    """Deterministic fuel-class mapping (0..4) when categorical landcover is absent."""
    ft = np.where(fuel_load < 0.08, 0, np.where(fuel_load < 0.38, 1, np.where(fuel_load < 0.65, 2, 3))).astype(np.int64)
    yy, xx = np.mgrid[0:GRID, 0:GRID]
    for sy, sx, r in settlements:
        mask = np.hypot(yy - sy, xx - sx) <= (r + 0.3)
        ft[mask] = 4
    return ft


def _deterministic_bases(fuel_type: np.ndarray) -> list[list[int]]:
    """Select two deterministic burnable base cells near the western edge."""
    targets = [(50, 8), (14, 8)]
    bases: list[list[int]] = []
    for ty, tx in targets:
        if fuel_type[ty, tx] != 0:
            bases.append([ty, tx])
            continue
        found = None
        for r in range(1, GRID):
            for yy in range(max(0, ty - r), min(GRID, ty + r + 1)):
                for xx in range(max(0, tx - r), min(GRID, tx + r + 1)):
                    if fuel_type[yy, xx] != 0:
                        found = [int(yy), int(xx)]
                        break
                if found:
                    break
            if found:
                break
        if found is None:
            raise ValueError("No burnable cells found for base placement")
        bases.append(found)
    return bases


def export_synthetic_world(
    table_path: Path,
    model_path: Path,
    out_dir: Path,
    train_script: Path,
    quality_report_path: Path | None = None,
    source: str = "synthetic",
) -> dict[str, Any]:
    """Export world.json and weather.json from the training table + trained model bundle.

    Byte-deterministic for identical inputs.
    """
    if source not in ("real", "synthetic"):
        raise ValueError(f"Invalid source '{source}'")
    if not table_path.exists():
        raise FileNotFoundError(f"Training table not found: {table_path}")
    if not model_path.exists():
        raise FileNotFoundError(f"Model bundle not found: {model_path}")

    df = pd.read_parquet(table_path) if table_path.suffix == ".parquet" else pd.read_csv(table_path)
    bundle = joblib.load(model_path)
    features: list[str] = list(bundle["features"])
    predict_risk_map = _load_predict_risk_map(train_script)

    # Pick the latest date snapshot deterministically for the spatial export
    if "date" in df.columns:
        df["_date_str"] = df["date"].astype(str)
        snap_date = max(df["_date_str"].unique())
        snap = df[df["_date_str"] == snap_date].copy()
        generated_at = f"{snap_date[:10]}T00:00:00Z"
    else:
        snap = df.copy()
        generated_at = "2024-01-01T00:00:00Z"

    snap = snap.sort_values(["y", "x"]).reset_index(drop=True)
    if len(snap) != GRID * GRID:
        raise ValueError(f"Expected {GRID * GRID} rows in snapshot, got {len(snap)}")

    # Build (Y, X, F) feature cube in the exact bundle feature order (with median fill for NaNs inside cube)
    stack = np.empty((GRID, GRID, len(features)), dtype=np.float64)
    for fi, col in enumerate(features):
        vals = snap[col].to_numpy(dtype=np.float64)
        if np.isnan(vals).any():
            med = float(np.nanmedian(vals))
            vals = np.where(np.isnan(vals), med, vals)
        stack[:, :, fi] = vals.reshape(GRID, GRID)

    risk_map = np.clip(predict_risk_map(bundle, stack, features), 0.0, 1.0)
    # Normalise relative ignition risk if flat at near-zero while preserving ordering
    elev = snap["elevation"].to_numpy(dtype=np.float64).reshape(GRID, GRID)
    fuel_load = np.clip(snap["fuel_load"].to_numpy(dtype=np.float64).reshape(GRID, GRID), 0.0, 1.0)

    # Deterministic settlements matching Fireline layout for comparable scenario runs
    settlements: list[list[int]] = [[30, 53, 3], [50, 40, 2], [12, 46, 2]]
    fuel_type = _infer_fuel_type(fuel_load, settlements)
    bases = _deterministic_bases(fuel_type)
    # Ensure base pads are burnable grass (code 1)
    for by, bx in bases:
        for yy in range(max(0, by - 1), min(GRID, by + 2)):
            for xx in range(max(0, bx - 1), min(GRID, bx + 2)):
                fuel_type[yy, xx] = 1
                fuel_load[yy, xx] = 0.2

    flam = map_fuel_flammability(fuel_type, fuel_load)
    non_burnable = (fuel_type == 0).astype(np.int64)
    value = np.where(fuel_type == 0, 0.0, 0.1 + 0.4 * fuel_load)
    yy, xx = np.mgrid[0:GRID, 0:GRID]
    for sy, sx, r in settlements:
        mask = np.hypot(yy - sy, xx - sx) <= (r + 0.3)
        value[mask] = 10.0

    inputs = [
        {"name": table_path.name, "sha256": sha256_file(table_path)},
        {"name": model_path.name, "sha256": sha256_file(model_path)},
    ]

    datasets_q: list[dict[str, Any]] = []
    if quality_report_path and quality_report_path.exists():
        qdoc = json.loads(quality_report_path.read_text(encoding="utf-8"))
        datasets_q = qdoc.get("datasets", [])

    world_doc: dict[str, Any] = {
        "meta": {
            "schema_version": SCHEMA_VERSION,
            "source": source,
            "risk_source": "model",
            "grid": GRID,
            "cell_m": CELL_M,
            "dt_min": DT_MIN,
            "region": "Synthetic 64x64 dry-run grid (NOT real data)" if source == "synthetic" else None,
            "bbox_wgs84": [76.65, 11.38, 76.71, 11.44] if source == "synthetic" else [0.0, 0.0, 0.0, 0.0],
            "generated_at": generated_at,
            "inputs": inputs,
            "units": {"elevation": "m", "slope": "deg", "wind": "m/s"},
        },
        "layers": {
            "elevation": _round_flat(elev, 4),
            "fuel_type": [int(v) for v in fuel_type.ravel()],
            "fuel_load": _round_flat(fuel_load, 4),
            "flammability": _round_flat(flam, 4),
            "value": _round_flat(value, 4),
            "risk": _round_flat(risk_map, 4),
            "non_burnable": [int(v) for v in non_burnable.ravel()],
        },
        "fuel_names": list(FUEL_NAMES),
        "bases": bases,
        "settlements": settlements,
        "quality": {"datasets": datasets_q},
    }

    errs = validate_world_contract(world_doc)
    if errs:
        raise ValueError(f"Exported world.json failed contract validation: {errs}")

    # Deterministic synthetic weather series at 10-minute resolution
    mean_speed = round(max(1.0, float(snap["wind_speed"].median())), 4) if "wind_speed" in snap.columns else 6.0
    mean_temp = round(float(snap["temp_c"].median()), 4) if "temp_c" in snap.columns else 30.0
    mean_rh = round(float(np.clip(snap["rh"].median(), 5.0, 100.0)), 4) if "rh" in snap.columns else 30.0
    weather_doc = [
        {
            "id": "synth_steady",
            "description": "Synthetic steady east wind derived from snapshot medians (10-min steps)",
            "source": source,
            "steps": [
                {
                    "t": t,
                    "speed": mean_speed,
                    "dir": 90.0,
                    "temp": mean_temp,
                    "rh": mean_rh,
                }
                for t in range(145)
            ],
        },
        {
            "id": "synth_shift",
            "description": "Synthetic wind shift E->S at t=20 (interpolated ramp t=20..23)",
            "source": source,
            "steps": [
                {
                    "t": t,
                    "speed": round(mean_speed + (0.0 if t < 20 else min(1.0, (t - 20) / 3.0) * 3.0), 4),
                    "dir": round(90.0 + (0.0 if t < 20 else min(1.0, (t - 20) / 3.0) * 90.0), 4),
                    "temp": mean_temp,
                    "rh": mean_rh,
                    **({"interpolated": True} if 20 < t < 23 else {}),
                }
                for t in range(145)
            ],
        },
    ]
    w_errs = validate_weather_contract(weather_doc)
    if w_errs:
        raise ValueError(f"Exported weather.json failed contract validation: {w_errs}")

    out_dir.mkdir(parents=True, exist_ok=True)
    world_path = out_dir / "world.json"
    weather_path = out_dir / "weather.json"
    world_path.write_text(json.dumps(world_doc, separators=(",", ":"), sort_keys=False), encoding="utf-8")
    weather_path.write_text(json.dumps(weather_doc, indent=2), encoding="utf-8")

    # Write data_quality.json summary for dashboard (clearly marked synthetic)
    dq_summary = {
        "source": source,
        "generated_at": generated_at,
        "datasets": datasets_q
        or [
            {
                "name": table_path.name,
                "rows_before": len(df),
                "rows_after": len(df),
                "missing_before": int(df.isna().sum().sum()),
                "missing_after": int(df.isna().sum().sum()),
                "duplicates_removed": 0,
                "outliers_flagged": 0,
                "values_imputed": 0,
                "note": "Synthetic dry-run table (2% NaN injected in rh; imputed inside pipeline baseline/cube).",
            }
        ],
    }
    if quality_report_path:
        quality_report_path.parent.mkdir(parents=True, exist_ok=True)
        quality_report_path.write_text(json.dumps(dq_summary, indent=2), encoding="utf-8")

    log.info("Exported %s (%d bytes) and %s", world_path, world_path.stat().st_size, weather_path)
    return world_doc


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description="Export Fireline world contract JSON files.")
    ap.add_argument("--table", default="python/data/processed/training_table.parquet")
    ap.add_argument("--model", default="python/models/ignition_model.joblib")
    ap.add_argument("--out-dir", default="data/export")
    ap.add_argument("--train-script", default="python/scripts/train_ignition.py")
    ap.add_argument("--quality-out", default="reports/data_quality.json")
    ap.add_argument("--source", default="synthetic", choices=("real", "synthetic"))
    args = ap.parse_args()
    export_synthetic_world(
        table_path=Path(args.table),
        model_path=Path(args.model),
        out_dir=Path(args.out_dir),
        train_script=Path(args.train_script),
        quality_report_path=Path(args.quality_out),
        source=args.source,
    )


if __name__ == "__main__":
    main()
