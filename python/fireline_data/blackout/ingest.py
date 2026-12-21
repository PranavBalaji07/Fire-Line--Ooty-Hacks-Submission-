"""Strict CSV loaders and SHA-256 hashing for data/raw/blackout/."""
from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

EXPECTED_SCHEMAS: dict[str, list[str]] = {
    "scenario_catalog.csv": [
        "scenario_id", "split", "initial_step", "last_truth_step", "initial_ignition_cell",
    ],
    "checkpoints.csv": [
        "scenario_id", "cutoff_step", "cutoff_minute", "forecast_horizon_steps_1", "forecast_horizon_steps_2",
    ],
    "sensor_sources.csv": [
        "source_id", "sensor_type", "thermal_units", "description",
    ],
    "thermal_packets.csv": [
        "scenario_id", "packet_id", "source_id", "cell_id", "event_step", "available_step",
        "thermal_value", "thermal_unit", "quality_hint",
    ],
    "weather_packets.csv": [
        "scenario_id", "packet_id", "station_id", "event_step", "available_step",
        "x_m", "y_m", "wind_speed", "speed_unit", "wind_from_deg", "temp_c", "humidity_pct",
    ],
    "calibration_truth.csv": [
        "scenario_id", "cutoff_step", "cell_id", "burning_now", "affected_now",
        "new_affected_3", "new_affected_6", "burnable",
    ],
    "core_reference/terrain.csv": [
        "cell_id", "x_m", "y_m", "elevation", "elevation_unit", "fuel_density",
        "fuel_moisture", "land_cover",
    ],
    "core_reference/weather.csv": [
        "station_id", "hour", "x_m", "y_m", "wind_speed", "speed_unit",
        "wind_from_deg", "temp_c", "humidity_pct",
    ],
    "core_reference/historical_transitions.csv": [
        "scenario_id", "fuel_density", "moisture", "slope_deg",
        "wind_toward_target_ms", "distance_m", "ignited_next_step",
    ],
    "core_reference/resources.csv": [
        "unit_id", "start_cell", "speed_m_per_min", "capacity_cells", "cooldown_min",
    ],
}


@dataclass
class BlackoutRawData:
    scenario_catalog: pd.DataFrame
    checkpoints: pd.DataFrame
    sensor_sources: pd.DataFrame
    thermal_packets: pd.DataFrame
    weather_packets: pd.DataFrame
    calibration_truth: pd.DataFrame
    terrain: pd.DataFrame
    core_weather: pd.DataFrame
    historical_transitions: pd.DataFrame
    resources: pd.DataFrame
    hashes: list[dict[str, str]]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _load_csv(raw_dir: Path, rel: str) -> pd.DataFrame:
    path = raw_dir / rel
    if not path.is_file():
        raise FileNotFoundError(f"Missing required Blackout dataset file: {path}")
    df = pd.read_csv(path)
    expected = EXPECTED_SCHEMAS[rel]
    missing = [c for c in expected if c not in df.columns]
    if missing:
        raise ValueError(f"Schema mismatch in {rel}: missing columns {missing}; found {list(df.columns)}")
    return df


def load_blackout_raw(raw_dir: Path) -> BlackoutRawData:
    """Load and schema-validate every raw CSV in data/raw/blackout/."""
    hashes = [
        {"name": rel, "sha256": sha256_file(raw_dir / rel)}
        for rel in sorted(EXPECTED_SCHEMAS.keys())
    ]
    return BlackoutRawData(
        scenario_catalog=_load_csv(raw_dir, "scenario_catalog.csv"),
        checkpoints=_load_csv(raw_dir, "checkpoints.csv"),
        sensor_sources=_load_csv(raw_dir, "sensor_sources.csv"),
        thermal_packets=_load_csv(raw_dir, "thermal_packets.csv"),
        weather_packets=_load_csv(raw_dir, "weather_packets.csv"),
        calibration_truth=_load_csv(raw_dir, "calibration_truth.csv"),
        terrain=_load_csv(raw_dir, "core_reference/terrain.csv"),
        core_weather=_load_csv(raw_dir, "core_reference/weather.csv"),
        historical_transitions=_load_csv(raw_dir, "core_reference/historical_transitions.csv"),
        resources=_load_csv(raw_dir, "core_reference/resources.csv"),
        hashes=hashes,
    )


def parse_cell_id(cell_id: str, grid: int = 64) -> tuple[int, int]:
    """Parse 'C0000'..'C4095' into (data_row, data_col)."""
    if not isinstance(cell_id, str) or not cell_id.startswith("C"):
        raise ValueError(f"Invalid cell_id format: {cell_id!r}")
    idx = int(cell_id[1:])
    if idx < 0 or idx >= grid * grid:
        raise ValueError(f"cell_id out of range: {cell_id!r}")
    return idx // grid, idx % grid
