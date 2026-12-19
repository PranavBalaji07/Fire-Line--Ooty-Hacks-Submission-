"""Data cleaning with explicit boolean flag columns for every imputed or clipped value."""
from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import asdict, dataclass

import numpy as np
import pandas as pd

log = logging.getLogger(__name__)


@dataclass
class CleaningReport:
    name: str
    rows_before: int
    rows_after: int
    missing_before: int
    missing_after: int
    duplicates_removed: int
    outliers_flagged: int
    values_imputed: int

    def to_dict(self) -> dict:
        return asdict(self)


def harmonise_units(df: pd.DataFrame, wind_unit: str = "m/s", temp_unit: str = "C") -> pd.DataFrame:
    """Convert common wind speed and temperature units to SI (m/s, deg C)."""
    out = df.copy()
    if "wind_speed" in out.columns:
        if wind_unit == "km/h":
            out["wind_speed"] = out["wind_speed"] / 3.6
        elif wind_unit == "mph":
            out["wind_speed"] = out["wind_speed"] * 0.44704
        elif wind_unit == "knots":
            out["wind_speed"] = out["wind_speed"] * 0.514444
        elif wind_unit != "m/s":
            raise ValueError(f"Unsupported wind unit: {wind_unit}")
    if "temp_c" in out.columns:
        if temp_unit == "K":
            out["temp_c"] = out["temp_c"] - 273.15
        elif temp_unit == "F":
            out["temp_c"] = (out["temp_c"] - 32.0) * (5.0 / 9.0)
        elif temp_unit != "C":
            raise ValueError(f"Unsupported temp unit: {temp_unit}")
    return out


def clean_table(
    df: pd.DataFrame,
    name: str = "dataset",
    subset_dedupe: list[str] | None = None,
    bounds: Mapping[str, tuple[float, float]] | None = None,
    impute_cols: list[str] | None = None,
) -> tuple[pd.DataFrame, CleaningReport]:
    """Deduplicate, flag/clip out-of-range outliers, and median-impute missing numeric columns.

    Adds `<col>_outlier` and `<col>_imputed` boolean flag columns whenever a correction occurs.
    """
    rows_before = len(df)
    missing_before = int(df.isna().sum().sum())
    out = df.drop_duplicates(subset=subset_dedupe).reset_index(drop=True)
    duplicates_removed = rows_before - len(out)

    outliers_flagged = 0
    if bounds:
        for col, (lo, hi) in bounds.items():
            if col not in out.columns:
                continue
            s = out[col]
            mask = s.notna() & ((s < lo) | (s > hi))
            n_out = int(mask.sum())
            if n_out > 0:
                out[f"{col}_outlier"] = mask.astype(bool)
                out.loc[mask, col] = np.clip(s.loc[mask], lo, hi)
                outliers_flagged += n_out

    values_imputed = 0
    cols = impute_cols if impute_cols is not None else [
        c for c in out.columns if pd.api.types.is_numeric_dtype(out[c]) and not pd.api.types.is_bool_dtype(out[c])
    ]
    for col in cols:
        if col not in out.columns:
            continue
        na_mask = out[col].isna()
        n_na = int(na_mask.sum())
        if n_na > 0:
            fill_val = float(out[col].median())
            if np.isnan(fill_val):
                raise ValueError(f"Column '{col}' is entirely NaN; cannot impute")
            out[f"{col}_imputed"] = na_mask.astype(bool)
            out.loc[na_mask, col] = fill_val
            values_imputed += n_na

    missing_after = int(out.isna().sum().sum())
    report = CleaningReport(
        name=name,
        rows_before=rows_before,
        rows_after=len(out),
        missing_before=missing_before,
        missing_after=missing_after,
        duplicates_removed=duplicates_removed,
        outliers_flagged=outliers_flagged,
        values_imputed=values_imputed,
    )
    log.info("Cleaned %s: %s", name, report.to_dict())
    return out, report
