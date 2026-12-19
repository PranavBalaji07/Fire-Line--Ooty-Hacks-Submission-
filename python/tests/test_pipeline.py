"""Tests for Fireline Python data pipeline, contract validation, exporter, and trainer."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[2]
PY_DIR = ROOT / "python"
sys.path.insert(0, str(PY_DIR))

from fireline_data.build_training_table import build_training_table
from fireline_data.clean import clean_table, harmonise_units
from fireline_data.contract import (
    GRID,
    validate_weather_contract,
    validate_world_contract,
)
from fireline_data.export_world import export_synthetic_world
from fireline_data.features import (
    dryness_index,
    terrain_derivatives,
    wind_components,
    wind_slope_alignment,
)
from fireline_data.grid import (
    interpolate_weather_10min,
    resample_categorical,
    resample_continuous,
)


def test_clean_table_flags_and_dedupe():
    df = pd.DataFrame({
        "x": [0, 0, 1, 2],
        "y": [0, 0, 1, 2],
        "rh": [50.0, 50.0, np.nan, 150.0],
        "temp_c": [20.0, 20.0, 25.0, 30.0],
    })
    cleaned, rep = clean_table(df, name="t", subset_dedupe=["x", "y"], bounds={"rh": (0.0, 100.0)})
    assert rep.duplicates_removed == 1
    assert rep.outliers_flagged == 1
    assert rep.values_imputed == 1
    assert rep.missing_after == 0
    assert "rh_outlier" in cleaned.columns
    assert "rh_imputed" in cleaned.columns
    assert cleaned["rh"].max() <= 100.0


def test_harmonise_units():
    df = pd.DataFrame({"wind_speed": [36.0], "temp_c": [300.15]})
    out = harmonise_units(df, wind_unit="km/h", temp_unit="K")
    assert np.isclose(out["wind_speed"].iloc[0], 10.0)
    assert np.isclose(out["temp_c"].iloc[0], 27.0)


def test_grid_resampling_and_weather_interpolation():
    src = np.arange(16, dtype=float).reshape(4, 4)
    out = resample_continuous(src, (GRID, GRID))
    assert out.shape == (GRID, GRID)
    assert np.isclose(out.mean(), src.mean(), atol=0.1)

    cat = np.array([[1, 1, 2, 2], [1, 1, 2, 2], [3, 3, 4, 4], [3, 3, 4, 4]])
    cout = resample_categorical(cat, (2, 2))
    assert cout.tolist() == [[1, 2], [3, 4]]

    wx = pd.DataFrame({
        "t": [0, 10, 20],
        "speed": [5.0, 7.0, 9.0],
        "dir": [350.0, 10.0, 30.0],
        "temp": [28.0, 30.0, 32.0],
        "rh": [40.0, 35.0, 30.0],
    })
    steps = interpolate_weather_10min(wx, max_steps=20)
    assert len(steps) == 21
    assert steps[5].get("interpolated") is True
    assert "interpolated" not in steps[10]
    # Shortest arc between 350 and 10 is 0 (360 % 360)
    assert steps[5]["dir"] < 5.0 or steps[5]["dir"] > 355.0


def test_features_physics_conventions():
    elev = np.tile(np.linspace(1000, 0, GRID)[:, None], (1, GRID))  # rising northward (smaller y)
    td = terrain_derivatives(elev, cell_m=100.0)
    assert np.all(td["slope"] > 0)
    # Downslope points south (180 deg)
    assert np.allclose(td["aspect"][1:-1, 1:-1], 180.0, atol=1e-3)
    u, v = wind_components(10.0, 90.0)
    assert np.isclose(u, 10.0) and np.isclose(v, 0.0)
    # Wind blowing north (0 deg) aligns +1 with upslope north (aspect 180 -> upslope 0)
    align = wind_slope_alignment(0.0, np.array([[180.0]]))
    assert np.isclose(align[0, 0], 1.0)
    d = dryness_index(np.array([35.0, 15.0]), np.array([15.0, 80.0]))
    assert d[0] > d[1]


def test_trainer_smoke_and_export_roundtrip_deterministic(tmp_path: Path):
    table = tmp_path / "synth_3d.parquet"
    model = tmp_path / "ignition_model.joblib"
    rep_dir = tmp_path / "reports"
    cfg_path = tmp_path / "cfg.yaml"
    export_a = tmp_path / "export_a"
    export_b = tmp_path / "export_b"

    # Generate 3-day synthetic table
    subprocess.run(
        [sys.executable, str(PY_DIR / "scripts" / "make_synthetic_data.py"), "--out", str(table), "--days", "3"],
        check=True,
        cwd=str(PY_DIR),
    )
    # Also test build_training_table helper on a slice
    raw_df = pd.read_parquet(table).head(200)
    clean_table_path = tmp_path / "cleaned.parquet"
    rep = build_training_table(raw_df, clean_table_path)
    assert rep.rows_after == 200

    # Smoke-test the verbatim trainer with light params
    cfg = yaml.safe_load((PY_DIR / "configs" / "train_ignition.yaml").read_text(encoding="utf-8"))
    cfg["data"]["path"] = str(table)
    cfg["cv"]["n_splits"] = 3
    cfg["model"]["params"]["n_estimators"] = 40
    cfg["shap"]["sample_size"] = 100
    cfg["output"]["model_path"] = str(model)
    cfg["output"]["report_dir"] = str(rep_dir)
    cfg_path.write_text(yaml.safe_dump(cfg), encoding="utf-8")

    subprocess.run(
        [sys.executable, str(PY_DIR / "scripts" / "train_ignition.py"), "--config", str(cfg_path)],
        check=True,
        cwd=str(PY_DIR),
    )
    assert (rep_dir / "ignition_metrics.json").exists()
    assert model.exists()

    # Deterministic export round-trip
    doc_a = export_synthetic_world(table, model, export_a, PY_DIR / "scripts" / "train_ignition.py", tmp_path / "dq_a.json", source="synthetic")
    doc_b = export_synthetic_world(table, model, export_b, PY_DIR / "scripts" / "train_ignition.py", tmp_path / "dq_b.json", source="synthetic")
    assert validate_world_contract(doc_a) == []
    assert validate_world_contract(doc_b) == []
    assert (export_a / "world.json").read_bytes() == (export_b / "world.json").read_bytes()
    assert (export_a / "weather.json").read_bytes() == (export_b / "weather.json").read_bytes()

    import json
    wx = json.loads((export_a / "weather.json").read_text(encoding="utf-8"))
    assert validate_weather_contract(wx) == []


def test_contract_rejects_bad_world():
    bad = {"meta": {"schema_version": 2}, "layers": {}, "fuel_names": [], "bases": [], "settlements": [], "quality": {}}
    errs = validate_world_contract(bad)
    assert len(errs) >= 4
