"""Data loaders and strict schema validators for tabular and grid inputs."""
from __future__ import annotations

import hashlib
import logging
from collections.abc import Iterable
from pathlib import Path

import pandas as pd

log = logging.getLogger(__name__)


def sha256_file(path: Path) -> str:
    """Return hex SHA-256 digest of a file."""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_tabular(path: str | Path, required_columns: Iterable[str] = ()) -> pd.DataFrame:
    """Load CSV or Parquet input and fail loudly if file or required columns are missing."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Input file not found: {p}")
    suffix = p.suffix.lower()
    if suffix == ".parquet":
        df = pd.read_parquet(p)
    elif suffix in (".csv", ".txt"):
        df = pd.read_csv(p)
    else:
        raise ValueError(f"Unsupported tabular format '{suffix}' for {p} (expected .csv or .parquet)")
    missing = [c for c in required_columns if c not in df.columns]
    if missing:
        raise KeyError(f"{p.name} missing required columns {missing}; found {list(df.columns)}")
    log.info("Loaded %s: %d rows, %d cols", p.name, len(df), len(df.columns))
    return df


def validate_grid_bounds(df: pd.DataFrame, x_col: str, y_col: str, grid_size: int = 64) -> None:
    """Ensure integer grid coordinates fall within [0, grid_size - 1]."""
    for col in (x_col, y_col):
        if col not in df.columns:
            raise KeyError(f"Coordinate column '{col}' missing")
        if df[col].isna().any():
            raise ValueError(f"Coordinate column '{col}' contains NaN values")
        mn, mx = int(df[col].min()), int(df[col].max())
        if mn < 0 or mx >= grid_size:
            raise ValueError(f"Column '{col}' out of bounds [{mn}, {mx}]; expected [0, {grid_size - 1}]")
