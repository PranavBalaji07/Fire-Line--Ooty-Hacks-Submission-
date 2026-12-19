"""Spatial alignment to the 64x64 @100m grid and temporal interpolation to 10-minute steps."""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import mode

from .contract import GRID


def resample_continuous(arr: np.ndarray, out_shape: tuple[int, int] = (GRID, GRID)) -> np.ndarray:
    """Area-weighted box averaging / bilinear resampling onto out_shape (row 0 = north)."""
    arr = np.asarray(arr, dtype=np.float64)
    in_h, in_w = arr.shape
    out_h, out_w = out_shape
    if (in_h, in_w) == (out_h, out_w):
        return arr.copy()
    out = np.empty((out_h, out_w), dtype=np.float64)
    y_edges = np.linspace(0.0, in_h, out_h + 1)
    x_edges = np.linspace(0.0, in_w, out_w + 1)
    for oy in range(out_h):
        y0, y1 = y_edges[oy], y_edges[oy + 1]
        iy0, iy1 = int(np.floor(y0)), int(np.ceil(y1))
        for ox in range(out_w):
            x0, x1 = x_edges[ox], x_edges[ox + 1]
            ix0, ix1 = int(np.floor(x0)), int(np.ceil(x1))
            num = 0.0
            den = 0.0
            for iy in range(max(0, iy0), min(in_h, iy1)):
                wy = min(y1, iy + 1.0) - max(y0, float(iy))
                for ix in range(max(0, ix0), min(in_w, ix1)):
                    val = arr[iy, ix]
                    if np.isnan(val):
                        continue
                    wx = min(x1, ix + 1.0) - max(x0, float(ix))
                    w = wy * wx
                    num += w * val
                    den += w
            out[oy, ox] = num / den if den > 0 else np.nan
    return out


def resample_categorical(arr: np.ndarray, out_shape: tuple[int, int] = (GRID, GRID)) -> np.ndarray:
    """Majority-vote (mode) resampling for categorical rasters onto out_shape."""
    arr = np.asarray(arr, dtype=np.int64)
    in_h, in_w = arr.shape
    out_h, out_w = out_shape
    if (in_h, in_w) == (out_h, out_w):
        return arr.copy()
    out = np.zeros((out_h, out_w), dtype=np.int64)
    y_edges = np.linspace(0.0, in_h, out_h + 1)
    x_edges = np.linspace(0.0, in_w, out_w + 1)
    for oy in range(out_h):
        iy0 = int(np.floor(y_edges[oy]))
        iy1 = max(iy0 + 1, int(np.ceil(y_edges[oy + 1])))
        for ox in range(out_w):
            ix0 = int(np.floor(x_edges[ox]))
            ix1 = max(ix0 + 1, int(np.ceil(x_edges[ox + 1])))
            patch = arr[max(0, iy0):min(in_h, iy1), max(0, ix0):min(in_w, ix1)].ravel()
            res = mode(patch, keepdims=False)
            out[oy, ox] = int(res.mode)
    return out


def interpolate_weather_10min(df: pd.DataFrame, max_steps: int = 144, dt_min: int = 10) -> list[dict]:
    """Interpolate weather rows (with minute index `minute` or `t`) to 10-minute steps.

    Handles shortest-arc circular interpolation for wind direction (`dir`, degrees toward).
    Flags interpolated steps with `"interpolated": true`.
    """
    required = {"speed", "dir", "temp", "rh"}
    missing = required - set(df.columns)
    if missing:
        raise KeyError(f"Weather dataframe missing columns: {sorted(missing)}")

    work = df.copy()
    if "t" in work.columns:
        work["_t"] = work["t"].astype(float)
    elif "minute" in work.columns:
        work["_t"] = work["minute"].astype(float) / float(dt_min)
    else:
        raise KeyError("Weather dataframe must contain 't' (step index) or 'minute'")
    work = work.sort_values("_t").drop_duplicates(subset=["_t"])
    ts = work["_t"].to_numpy(dtype=np.float64)
    obs_set = set(np.round(ts).astype(int).tolist())

    grid_t = np.arange(0, max_steps + 1, dtype=np.float64)
    speed = np.interp(grid_t, ts, work["speed"].to_numpy(dtype=np.float64))
    temp = np.interp(grid_t, ts, work["temp"].to_numpy(dtype=np.float64))
    rh = np.clip(np.interp(grid_t, ts, work["rh"].to_numpy(dtype=np.float64)), 0.0, 100.0)

    rad = np.radians(work["dir"].to_numpy(dtype=np.float64))
    unwrapped = np.degrees(np.unwrap(rad))
    dir_interp = np.interp(grid_t, ts, unwrapped) % 360.0

    steps: list[dict] = []
    for t_i in range(max_steps + 1):
        rec: dict = {
            "t": t_i,
            "speed": round(max(0.0, float(speed[t_i])), 4),
            "dir": round(float(dir_interp[t_i]), 4),
            "temp": round(float(temp[t_i]), 4),
            "rh": round(float(rh[t_i]), 4),
        }
        if t_i not in obs_set:
            rec["interpolated"] = True
        steps.append(rec)
    return steps
