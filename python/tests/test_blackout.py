"""Unit tests for PS1 Blackout cleaning rules, immutability, row flipping, and contract validation."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
from fireline_data.blackout.clean import (
    clean_core_weather,
    clean_historical_transitions,
    clean_terrain,
    clean_thermal_packets,
    clean_weather_packets,
)
from fireline_data.blackout.export import _data_to_engine_row
from fireline_data.contract import validate_weather_contract, validate_world_contract


def test_clean_terrain_rules_and_immutability() -> None:
    df = pd.DataFrame([
        {"cell_id": "C0000", "x_m": 0, "y_m": 0, "elevation": 5000.0, "elevation_unit": "ft", "fuel_density": -999.0, "fuel_moisture": np.nan, "land_cover": "forest"},
        {"cell_id": "C0000", "x_m": 0, "y_m": 0, "elevation": 5000.0, "elevation_unit": "ft", "fuel_density": -999.0, "fuel_moisture": np.nan, "land_cover": "forest"},
        {"cell_id": "C0001", "x_m": 100, "y_m": 0, "elevation": 1600.0, "elevation_unit": "m", "fuel_density": 0.6, "fuel_moisture": 0.25, "land_cover": "forest"},
        {"cell_id": "C0002", "x_m": 200, "y_m": 0, "elevation": 1700.0, "elevation_unit": "m", "fuel_density": 0.0, "fuel_moisture": 0.1, "land_cover": "rock"},
    ])
    snap = df.copy(deep=True)
    cleaned, stats = clean_terrain(df)

    pd.testing.assert_frame_equal(df, snap)  # immutable input
    assert stats.duplicates_removed == 1
    assert len(cleaned) == 3
    row0 = cleaned[cleaned["cell_id"] == "C0000"].iloc[0]
    assert np.isclose(row0["elevation_m"], 5000.0 * 0.3048)
    assert bool(row0["elevation_converted_ft"]) is True
    assert bool(row0["fuel_density_imputed"]) is True
    assert np.isclose(row0["fuel_density"], 0.6)
    assert bool(row0["fuel_moisture_imputed"]) is True
    assert np.isclose(row0["fuel_moisture"], 0.25)
    assert int(cleaned[cleaned["cell_id"] == "C0002"].iloc[0]["non_burnable"]) == 1
    assert int(cleaned[["elevation_m", "fuel_density", "fuel_moisture"]].isna().sum().sum()) == 0


def test_clean_weather_packets_rejects_corrupt_directions_without_wrapping() -> None:
    df = pd.DataFrame([
        {"scenario_id": "CAL01", "packet_id": "W1", "station_id": "S1", "event_step": 1, "available_step": 2, "x_m": 350, "y_m": 350, "wind_speed": 36.0, "speed_unit": "km/h", "wind_from_deg": 400.0, "temp_c": 25.0, "humidity_pct": 120.0},
        {"scenario_id": "CAL01", "packet_id": "W2", "station_id": "S1", "event_step": 1, "available_step": 2, "x_m": 350, "y_m": 350, "wind_speed": 36.0, "speed_unit": "km/h", "wind_from_deg": 400.0, "temp_c": 25.0, "humidity_pct": 120.0},
        {"scenario_id": "CAL01", "packet_id": "W3", "station_id": "S2", "event_step": 1, "available_step": 3, "x_m": 1150, "y_m": 350, "wind_speed": 75.0, "speed_unit": "m/s", "wind_from_deg": -45.0, "temp_c": -999.0, "humidity_pct": 40.0},
    ])
    snap = df.copy(deep=True)
    cleaned, stats = clean_weather_packets(df)

    pd.testing.assert_frame_equal(df, snap)
    assert stats.duplicates_removed == 1
    r0 = cleaned.iloc[0]
    assert np.isclose(r0["wind_speed_ms"], 10.0)
    assert pd.isna(r0["wind_from_deg"]) and bool(r0["flag_dir_masked"]) is True
    assert pd.isna(r0["humidity_pct"]) and bool(r0["flag_rh_masked"]) is True
    assert np.isclose(r0["temp_c"], 25.0)  # valid sibling preserved

    r1 = cleaned.iloc[1]
    assert pd.isna(r1["wind_speed_ms"]) and bool(r1["flag_speed_masked"]) is True
    assert pd.isna(r1["wind_from_deg"]) and bool(r1["flag_dir_masked"]) is True
    assert pd.isna(r1["temp_c"]) and bool(r1["flag_temp_masked"]) is True
    assert np.isclose(r1["humidity_pct"], 40.0)


def test_clean_thermal_packets_drops_corrupt_and_converts_pct() -> None:
    df = pd.DataFrame([
        {"scenario_id": "CAL01", "packet_id": "T1", "source_id": "DRONE_A", "cell_id": "C0001", "event_step": 5, "available_step": 7, "thermal_value": 50.0, "thermal_unit": "pct", "quality_hint": 0.9},
        {"scenario_id": "CAL01", "packet_id": "T2", "source_id": "DRONE_A", "cell_id": "C0001", "event_step": 5, "available_step": 7, "thermal_value": 50.0, "thermal_unit": "pct", "quality_hint": 0.9},
        {"scenario_id": "CAL01", "packet_id": "T3", "source_id": "DRONE_A", "cell_id": "C0002", "event_step": 5, "available_step": 7, "thermal_value": -999.0, "thermal_unit": "fraction", "quality_hint": 0.5},
        {"scenario_id": "CAL01", "packet_id": "T4", "source_id": "SAT_A", "cell_id": "C0003", "event_step": 5, "available_step": 7, "thermal_value": np.nan, "thermal_unit": "fraction", "quality_hint": 0.5},
        {"scenario_id": "CAL01", "packet_id": "T5", "source_id": "SAT_A", "cell_id": "C0004", "event_step": 5, "available_step": 7, "thermal_value": -0.2, "thermal_unit": "fraction", "quality_hint": 0.5},
        {"scenario_id": "CAL01", "packet_id": "T6", "source_id": "SAT_A", "cell_id": "C0005", "event_step": 5, "available_step": 7, "thermal_value": 1.4, "thermal_unit": "fraction", "quality_hint": 0.5},
        {"scenario_id": "CAL01", "packet_id": "T7", "source_id": "GROUND_A", "cell_id": "C0006", "event_step": 5, "available_step": 7, "thermal_value": 120.0, "thermal_unit": "pct", "quality_hint": 0.5},
    ])
    cleaned, stats = clean_thermal_packets(df)
    assert stats.duplicates_removed == 1
    assert len(cleaned) == 1
    assert np.isclose(cleaned.iloc[0]["thermal_norm"], 0.5)
    assert bool(cleaned.iloc[0]["flag_unit_pct_converted"]) is True


def test_clean_core_weather_and_transitions() -> None:
    cw = pd.DataFrame([
        {"station_id": "S1", "hour": 0, "x_m": 350, "y_m": 350, "wind_speed": 18.0, "speed_unit": "km/h", "wind_from_deg": 75.0, "temp_c": 22.0, "humidity_pct": 40.0},
        {"station_id": "S1", "hour": 0, "x_m": 350, "y_m": 350, "wind_speed": 18.0, "speed_unit": "km/h", "wind_from_deg": 75.0, "temp_c": 22.0, "humidity_pct": 40.0},
        {"station_id": "S2", "hour": 0, "x_m": 1150, "y_m": 350, "wind_speed": np.nan, "speed_unit": "m/s", "wind_from_deg": 80.0, "temp_c": 22.0, "humidity_pct": 42.0},
    ])
    cw_c, cw_s = clean_core_weather(cw)
    assert cw_s.duplicates_removed == 1
    assert cw_s.values_imputed == 1
    assert np.allclose(cw_c["wind_speed_ms"], [5.0, 5.0])

    ht = pd.DataFrame([
        {"scenario_id": 1, "fuel_density": 0.5, "moisture": 0.2, "slope_deg": 5.0, "wind_toward_target_ms": 3.0, "distance_m": 100.0, "ignited_next_step": 1},
        {"scenario_id": 1, "fuel_density": 0.5, "moisture": 0.2, "slope_deg": 5.0, "wind_toward_target_ms": 3.0, "distance_m": 100.0, "ignited_next_step": 1},
        {"scenario_id": 2, "fuel_density": 0.6, "moisture": np.nan, "slope_deg": 2.0, "wind_toward_target_ms": 1.0, "distance_m": 141.42, "ignited_next_step": 0},
    ])
    ht_c, ht_s = clean_historical_transitions(ht)
    assert ht_s.duplicates_removed == 1
    assert ht_s.values_imputed == 1
    assert bool(ht_c.iloc[1]["moisture_imputed"]) is True


def test_row_flip_round_trip_and_exported_real_contract() -> None:
    for r in (0, 17, 31, 63):
        ey = _data_to_engine_row(r, flip=True)
        assert _data_to_engine_row(ey, flip=True) == r

    world_path = Path("data/export/world.json")
    wx_path = Path("data/export/weather.json")
    if not world_path.exists():
        return
    doc = json.loads(world_path.read_text(encoding="utf-8"))
    errs = validate_world_contract(doc)
    assert errs == [], f"world.json errors: {errs}"
    assert doc["meta"]["source"] == "benchmark"
    assert "fuel_moisture" in doc["layers"]
    assert len(doc["layers"]["fuel_moisture"]) == 4096

    wx_doc = json.loads(wx_path.read_text(encoding="utf-8"))
    assert validate_weather_contract(wx_doc) == []
