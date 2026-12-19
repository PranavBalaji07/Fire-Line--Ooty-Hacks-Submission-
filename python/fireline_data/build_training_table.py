"""Build a validated training table matching the PART 2 trainer contract.

Labelling rule (documented for real-data integration in Phase C):
  - One row per (cell, timestep), with integer coordinates x, y in [0, 63] (y=0 north edge).
  - Target column `ignition` is binary 0/1: 1 if an ignition or active fire first occurred in cell (y, x)
    on timestep `date`, 0 otherwise.
  - Leakage columns (future fire state, burn duration, final burned mask) MUST be excluded.
"""
from __future__ import annotations

import logging
from pathlib import Path

import pandas as pd

from .clean import CleaningReport, clean_table
from .contract import GRID
from .ingest import validate_grid_bounds

log = logging.getLogger(__name__)


def build_training_table(
    raw_df: pd.DataFrame,
    out_path: str | Path,
    target_col: str = "ignition",
    x_col: str = "x",
    y_col: str = "y",
    time_col: str | None = "date",
    drop_leakage_cols: list[str] | None = None,
) -> CleaningReport:
    """Validate, clean, enforce contract columns, and write parquet/csv training table."""
    required = [target_col, x_col, y_col]
    if time_col:
        required.append(time_col)
    missing = [c for c in required if c not in raw_df.columns]
    if missing:
        raise KeyError(f"Missing contract columns: {missing}")

    validate_grid_bounds(raw_df, x_col, y_col, GRID)
    df = raw_df.copy()
    if drop_leakage_cols:
        to_drop = [c for c in drop_leakage_cols if c in df.columns]
        if to_drop:
            df = df.drop(columns=to_drop)

    dedupe_cols = [x_col, y_col] + ([time_col] if time_col else [])
    bounds = {
        "rh": (0.0, 100.0),
        "fuel_load": (0.0, 1.0),
        "dryness": (0.0, 1.0),
        "wind_speed": (0.0, 60.0),
        "slope": (0.0, 85.0),
    }
    cleaned, report = clean_table(df, name="training_table", subset_dedupe=dedupe_cols, bounds=bounds)
    # Keep imputation/outlier flags informative without breaking target contract
    cleaned[target_col] = cleaned[target_col].astype(int)
    cleaned[x_col] = cleaned[x_col].astype(int)
    cleaned[y_col] = cleaned[y_col].astype(int)

    p = Path(out_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.suffix == ".parquet":
        cleaned.to_parquet(p, index=False)
    else:
        cleaned.to_csv(p, index=False)
    log.info("Wrote training table %s (%d rows)", p, len(cleaned))
    return report
