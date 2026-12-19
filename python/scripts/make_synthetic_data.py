#!/usr/bin/env python
"""Generate a synthetic (cell, day) table to dry-run the training pipeline BEFORE the real data arrives."""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.ndimage import gaussian_filter


def smooth(rng, G, s):
    a = gaussian_filter(rng.normal(size=(G, G)), s)
    return (a - a.mean()) / a.std()


def main(out: str, G: int = 64, T: int = 40, seed: int = 0):
    rng = np.random.default_rng(seed)
    elev = smooth(rng, G, 6) * 120 + 1800
    gy, gx = np.gradient(elev, 100.0)
    slope = np.degrees(np.arctan(np.hypot(gx, gy)))
    fuel = 1 / (1 + np.exp(-smooth(rng, G, 4)))
    ndvi = np.clip(0.55 + 0.2 * smooth(rng, G, 5), 0, 1)
    yy, xx = np.mgrid[0:G, 0:G]
    rows = []
    for t in range(T):
        dry_day = rng.normal()
        dryness = np.clip(0.5 + 0.2 * dry_day + 0.1 * smooth(rng, G, 8), 0, 1)
        wind = np.clip(4 + 2 * rng.normal() + 0.5 * smooth(rng, G, 10), 0, None)
        wind_dir = rng.uniform(0, 360)
        align = np.cos(np.radians(wind_dir - np.degrees(np.arctan2(gy, gx))))
        temp = 24 + 4 * dry_day + 1.5 * smooth(rng, G, 10)
        rh = np.clip(55 - 12 * dry_day + 4 * smooth(rng, G, 10), 10, 100)
        logit = -9.5 + 2.5 * fuel + 4.0 * dryness + 0.15 * wind + 0.06 * slope + 0.5 * align * wind / 6 + 0.02 * (temp - 24) - 0.01 * (rh - 55)
        y = (rng.random((G, G)) < 1 / (1 + np.exp(-logit))).astype(int)
        df = pd.DataFrame({
            "date": pd.Timestamp("2024-01-01") + pd.Timedelta(days=t),
            "x": xx.ravel(), "y": yy.ravel(),
            "elevation": elev.ravel(), "slope": slope.ravel(), "fuel_load": fuel.ravel(), "ndvi": ndvi.ravel(),
            "dryness": dryness.ravel(), "wind_speed": wind.ravel(), "wind_slope_align": align.ravel(),
            "temp_c": temp.ravel(), "rh": rh.ravel(), "ignition": y.ravel()})
        rows.append(df)
    full = pd.concat(rows, ignore_index=True)
    # inject realistic mess so the pipeline is exercised
    full.loc[rng.random(len(full)) < 0.02, "rh"] = np.nan
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    full.to_parquet(out) if out.endswith(".parquet") else full.to_csv(out, index=False)
    print(f"wrote {out}: {len(full):,} rows, positive rate {full.ignition.mean():.3%}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/processed/training_table.parquet")
    ap.add_argument("--days", type=int, default=40)
    a = ap.parse_args()
    main(a.out, T=a.days)
