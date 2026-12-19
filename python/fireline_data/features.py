"""Physics-consistent terrain, fuel, weather, and alignment feature engineering."""
from __future__ import annotations

import numpy as np
from scipy.ndimage import convolve, uniform_filter

from .contract import CELL_M

FUEL_CLASS_FLAMMABILITY = {
    0: 0.0,   # non-burnable
    1: 1.0,   # grass
    2: 0.85,  # shrub
    3: 0.65,  # forest
    4: 0.5,   # settlement
}


def terrain_derivatives(elevation: np.ndarray, cell_m: float = CELL_M) -> dict[str, np.ndarray]:
    """Compute slope (deg), downslope aspect (deg CW from N), Laplacian curvature, and TRI ruggedness."""
    elev = np.asarray(elevation, dtype=np.float64)
    gy, gx = np.gradient(elev, cell_m)
    slope = np.degrees(np.arctan(np.hypot(gx, gy)))
    # y grows southward, matching TypeScript world.ts: atan2(-gx, gy)
    aspect = (np.degrees(np.arctan2(-gx, gy)) + 360.0) % 360.0
    lap_kernel = np.array([[0.0, 1.0, 0.0], [1.0, -4.0, 1.0], [0.0, 1.0, 0.0]]) / (cell_m * cell_m)
    curvature = convolve(elev, lap_kernel, mode="nearest")
    # Terrain Ruggedness Index (mean abs diff to 8 neighbours)
    diff_sq = np.zeros_like(elev)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy == 0 and dx == 0:
                continue
            shifted = np.roll(np.roll(elev, -dy, axis=0), -dx, axis=1)
            diff_sq += (shifted - elev) ** 2
    ruggedness = np.sqrt(diff_sq / 8.0)
    return {
        "slope": slope,
        "aspect": aspect,
        "curvature": curvature,
        "ruggedness": ruggedness,
    }


def map_fuel_flammability(fuel_type: np.ndarray, fuel_load: np.ndarray | None = None) -> np.ndarray:
    """Map Fireline fuel codes 0..4 to flammability in [0, 1]."""
    ft = np.asarray(fuel_type, dtype=np.int64)
    flam = np.zeros(ft.shape, dtype=np.float64)
    for code, val in FUEL_CLASS_FLAMMABILITY.items():
        flam[ft == code] = val
    if fuel_load is not None:
        fl = np.clip(np.asarray(fuel_load, dtype=np.float64), 0.0, 1.0)
        flam = np.where(ft == 0, 0.0, np.clip(flam * (0.85 + 0.15 * fl), 0.0, 1.0))
    return flam


def dryness_index(temp_c: np.ndarray | float, rh: np.ndarray | float) -> np.ndarray:
    """Simple vapour-pressure-deficit-inspired dryness index in [0, 1]."""
    t = np.asarray(temp_c, dtype=np.float64)
    r = np.clip(np.asarray(rh, dtype=np.float64), 0.0, 100.0)
    es = 0.6108 * np.exp((17.27 * t) / (t + 237.3))
    vpd = es * (1.0 - r / 100.0)
    return np.clip(vpd / 5.0, 0.0, 1.0)


def wind_components(speed: np.ndarray | float, dir_deg: np.ndarray | float) -> tuple[np.ndarray, np.ndarray]:
    """Return (u_east, v_north) for wind blowing TOWARD dir_deg (clockwise from north)."""
    rad = np.radians(dir_deg)
    u = np.asarray(speed, dtype=np.float64) * np.sin(rad)
    v = np.asarray(speed, dtype=np.float64) * np.cos(rad)
    return u, v


def wind_slope_alignment(wind_dir_deg: float, slope_aspect_deg: np.ndarray) -> np.ndarray:
    """Cosine alignment between wind direction (toward) and upslope direction."""
    upslope_deg = (slope_aspect_deg + 180.0) % 360.0
    diff_rad = np.radians(wind_dir_deg - upslope_deg)
    return np.cos(diff_rad)


def upwind_fuel_density(fuel_load: np.ndarray, wind_dir_deg: float, radius: int = 3) -> np.ndarray:
    """Local mean fuel load shifted slightly upwind (approximate upwind fuel availability)."""
    smooth = uniform_filter(np.asarray(fuel_load, dtype=np.float64), size=2 * radius + 1, mode="nearest")
    # upwind offset is opposite the direction wind blows toward
    rad = np.radians(wind_dir_deg)
    dy = round(float(np.cos(rad) * radius))   # north is -y, so blowing north (-y) -> upwind is +y
    dx = round(float(-np.sin(rad) * radius))
    return np.roll(np.roll(smooth, dy, axis=0), dx, axis=1)
