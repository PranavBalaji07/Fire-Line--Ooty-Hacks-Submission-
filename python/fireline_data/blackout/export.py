"""Deterministic exporter for the PS1 Blackout organiser benchmark dataset to Fireline contracts."""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np

from ..contract import (
    FUEL_NAMES,
    GRID,
    N_CELLS,
    validate_weather_contract,
    validate_world_contract,
)
from .clean import BlackoutCleanedData
from .ingest import BlackoutRawData, parse_cell_id


def _nearest_burnable(fuel: list[int], ey: int, ex: int) -> tuple[int, int]:
    if fuel[ey * GRID + ex] != 0:
        return ey, ex
    for r in range(1, GRID):
        for yy in range(max(0, ey - r), min(GRID, ey + r + 1)):
            for xx in range(max(0, ex - r), min(GRID, ex + r + 1)):
                if max(abs(yy - ey), abs(xx - ex)) != r:
                    continue
                if fuel[yy * GRID + xx] != 0:
                    return yy, xx
    return ey, ex


def _data_to_engine_row(data_row: int, flip: bool) -> int:
    return (GRID - 1 - data_row) if flip else data_row


def _round4(v: float) -> float:
    return round(float(v), 4)


def _compute_slope_deg(elev_grid: np.ndarray, cell_m: float = 100.0) -> np.ndarray:
    gy, gx = np.gradient(elev_grid, cell_m)
    return np.rad2deg(np.arctan(np.hypot(gx, gy)))


def export_blackout_contracts(
    raw: BlackoutRawData,
    cleaned: BlackoutCleanedData,
    dq_doc: dict[str, Any],
    cfg: dict[str, Any],
    export_dir: Path,
    blackout_dir: Path,
) -> dict[str, Any]:
    export_dir.mkdir(parents=True, exist_ok=True)
    blackout_dir.mkdir(parents=True, exist_ok=True)

    flip = bool(cfg["grid"]["flip_rows_to_engine"])
    fuel_map = cfg["fuel_mapping"]
    flam_map = cfg["flammability_by_cover"]
    rh_cfg = cfg["risk_heuristic"]
    generated_at = str(cfg["generated_at"])

    ter = cleaned.terrain
    if len(ter) != N_CELLS:
        raise ValueError(f"Expected {N_CELLS} unique terrain cells, got {len(ter)}")

    elev_eng = np.zeros((GRID, GRID), dtype=np.float64)
    fuel_type = [0] * N_CELLS
    fuel_load = [0.0] * N_CELLS
    fuel_moisture = [0.0] * N_CELLS
    flammability = [0.0] * N_CELLS
    non_burnable = [0] * N_CELLS
    value = [0.0] * N_CELLS

    for row in ter.itertuples(index=False):
        ey = _data_to_engine_row(int(row.data_row), flip)
        ex = int(row.data_col)
        idx = ey * GRID + ex
        lc = str(row.land_cover).lower()
        ft = int(fuel_map[lc])
        elev_eng[ey, ex] = float(row.elevation_m)
        fuel_type[idx] = ft
        fl = 0.0 if ft == 0 else float(np.clip(row.fuel_density, 0.0, 1.0))
        fm = float(np.clip(row.fuel_moisture, 0.0, 1.0))
        fuel_load[idx] = _round4(fl)
        fuel_moisture[idx] = _round4(fm)
        flammability[idx] = _round4(float(flam_map[lc]))
        non_burnable[idx] = 1 if ft == 0 else 0
        # Proxy value-at-risk (no settlement/asset layer supplied in Blackout)
        value[idx] = 0.0 if ft == 0 else _round4(0.1 + 0.4 * fl)

    slope_deg = _compute_slope_deg(elev_eng, float(cfg["grid"]["cell_m"]))
    elevation = [_round4(float(v)) for v in elev_eng.reshape(N_CELLS)]

    risk = [0.0] * N_CELLS
    for i in range(N_CELLS):
        if non_burnable[i] == 1:
            risk[i] = 0.0
            continue
        sn = float(np.clip(slope_deg.reshape(N_CELLS)[i] / float(rh_cfg["slope_norm_deg"]), 0.0, 1.0))
        sc = (
            float(rh_cfg["w_flam"]) * flammability[i]
            + float(rh_cfg["w_load"]) * fuel_load[i]
            + float(rh_cfg["w_dry"]) * (1.0 - fuel_moisture[i])
            + float(rh_cfg["w_slope"]) * sn
        )
        risk[i] = _round4(float(np.clip(sc, 0.0, 1.0)))

    # Fleet & bases from resources.csv (nearest burnable engine cell)
    fleet_entries: list[dict[str, Any]] = []
    bases_set: list[list[int]] = []
    for row in cleaned.resources.itertuples(index=False):
        dr, dc = parse_cell_id(str(row.start_cell), GRID)
        ey = _data_to_engine_row(dr, flip)
        ex = dc
        by, bx = _nearest_burnable(fuel_type, ey, ex)
        if [by, bx] not in bases_set:
            bases_set.append([by, bx])
        fleet_entries.append({
            "unit_id": str(row.unit_id),
            "start_cell": str(row.start_cell),
            "data_row": dr,
            "data_col": dc,
            "engine_row": by,
            "engine_col": bx,
            "speed_m_per_min": float(row.speed_m_per_min),
            "cells_per_step": _round4(float(row.cells_per_step)),
            "capacity_cells": int(row.capacity_cells),
            "cooldown_min": float(row.cooldown_min),
            "cooldown_steps": _round4(float(row.cooldown_steps)),
        })

    # Write world.json (schema_version 1 + optional fuel_moisture layer)
    world_doc = {
        "meta": {
            "schema_version": 1,
            "source": "benchmark",
            "risk_source": "heuristic",
            "grid": GRID,
            "cell_m": int(cfg["grid"]["cell_m"]),
            "dt_min": int(cfg["grid"]["dt_min"]),
            "region": str(cfg["region"]),
            "bbox_wgs84": [float(x) for x in cfg["bbox_wgs84"]],
            "generated_at": generated_at,
            "inputs": raw.hashes,
            "units": {
                "elevation": "m",
                "slope": "deg",
                "wind": "m/s",
                "fuel_moisture": "fraction_0_1",
            },
            "orientation": "engine_row = 63 - data_row" if flip else "direct",
        },
        "layers": {
            "elevation": elevation,
            "fuel_type": fuel_type,
            "fuel_load": fuel_load,
            "fuel_moisture": fuel_moisture,
            "flammability": flammability,
            "value": value,
            "risk": risk,
            "non_burnable": non_burnable,
        },
        "fuel_names": list(FUEL_NAMES),
        "bases": bases_set,
        "settlements": [],
        "quality": {
            "datasets": [
                {
                    "name": d["name"],
                    "rows_before": d["rows_before"],
                    "rows_after": d["rows_after"],
                    "missing_before": d["missing_before"],
                    "missing_after": d["missing_after"],
                    "duplicates_removed": d["duplicates_removed"],
                    "outliers_flagged": d["outliers_flagged"],
                    "values_imputed": d["values_imputed"],
                }
                for d in dq_doc["datasets"]
            ]
        },
    }

    world_errs = validate_world_contract(world_doc)
    if world_errs:
        raise ValueError(f"Exported world.json failed contract validation: {world_errs}")

    (export_dir / "world.json").write_text(
        json.dumps(world_doc, sort_keys=True, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )

    # Write fleet.json
    fleet_doc = {
        "source": "benchmark",
        "generated_at": generated_at,
        "units": fleet_entries,
    }
    (export_dir / "fleet.json").write_text(
        json.dumps(fleet_doc, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )

    # Write cleaned per-scenario packet streams + domain-median weather.json contract
    weather_contract: list[dict[str, Any]] = []
    scenario_counts: dict[str, dict[str, int]] = {}

    for scn_id in sorted(str(x) for x in raw.scenario_catalog["scenario_id"].unique()):
        sdir = blackout_dir / scn_id
        sdir.mkdir(parents=True, exist_ok=True)

        th_sub = cleaned.thermal_packets[cleaned.thermal_packets["scenario_id"] == scn_id].sort_values(
            ["event_step", "available_step", "packet_id"]
        )
        th_records = []
        for r in th_sub.itertuples(index=False):
            dr, dc = parse_cell_id(str(r.cell_id), GRID)
            th_records.append({
                "packet_id": str(r.packet_id),
                "source_id": str(r.source_id),
                "cell_id": str(r.cell_id),
                "data_row": dr,
                "data_col": dc,
                "engine_row": _data_to_engine_row(dr, flip),
                "engine_col": dc,
                "event_step": int(r.event_step),
                "available_step": int(r.available_step),
                "thermal_norm": _round4(float(r.thermal_norm)),
                "unit_pct_converted": bool(r.flag_unit_pct_converted),
                "quality_hint": _round4(float(r.quality_hint)) if np.isfinite(r.quality_hint) else None,
            })
        (sdir / "thermal.json").write_text(
            json.dumps({"scenario_id": scn_id, "source": "benchmark", "packets": th_records}, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )

        wx_sub = cleaned.weather_packets[cleaned.weather_packets["scenario_id"] == scn_id].sort_values(
            ["event_step", "available_step", "packet_id"]
        )
        wx_records = []
        for r in wx_sub.itertuples(index=False):
            wx_records.append({
                "packet_id": str(r.packet_id),
                "station_id": str(r.station_id),
                "event_step": int(r.event_step),
                "available_step": int(r.available_step),
                "x_m": float(r.x_m),
                "y_m": float(r.y_m),
                "wind_speed_ms": _round4(float(r.wind_speed_ms)) if np.isfinite(r.wind_speed_ms) else None,
                "wind_from_deg": _round4(float(r.wind_from_deg)) if np.isfinite(r.wind_from_deg) else None,
                "temp_c": _round4(float(r.temp_c)) if np.isfinite(r.temp_c) else None,
                "humidity_pct": _round4(float(r.humidity_pct)) if np.isfinite(r.humidity_pct) else None,
                "speed_converted_kmh": bool(r.speed_converted_kmh),
                "flag_speed_masked": bool(r.flag_speed_masked),
                "flag_dir_masked": bool(r.flag_dir_masked),
                "flag_temp_masked": bool(r.flag_temp_masked),
                "flag_rh_masked": bool(r.flag_rh_masked),
            })
        (sdir / "weather.json").write_text(
            json.dumps({"scenario_id": scn_id, "source": "benchmark", "packets": wx_records}, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )

        # Build continuous 10-min domain-median weather series (t=0..72) for world-contract weather.json
        steps = []
        last_spd, last_dir, last_tmp, last_rh = 6.5, 253.0, 25.0, 45.0
        for t in range(73):
            sub_t = wx_sub[wx_sub["event_step"] == t]
            interp = False
            spds = sub_t["wind_speed_ms"].dropna()
            if len(spds):
                last_spd = float(spds.median())
            else:
                interp = True
            dirs = sub_t["wind_from_deg"].dropna()
            if len(dirs):
                # Convert valid wind_from_deg to toward bearing (theta = from + 180)
                ang = np.deg2rad((dirs.to_numpy() + 180.0) % 360.0)
                last_dir = float((math.degrees(math.atan2(float(np.mean(np.sin(ang))), float(np.mean(np.cos(ang))))) + 360.0) % 360.0)
            else:
                interp = True
            tmps = sub_t["temp_c"].dropna()
            if len(tmps):
                last_tmp = float(tmps.median())
            else:
                interp = True
            rhs = sub_t["humidity_pct"].dropna()
            if len(rhs):
                last_rh = float(np.clip(rhs.median(), 0.0, 100.0))
            else:
                interp = True
            st_obj: dict[str, Any] = {
                "t": t,
                "speed": _round4(last_spd),
                "dir": _round4(last_dir),
                "temp": _round4(last_tmp),
                "rh": _round4(last_rh),
            }
            if interp:
                st_obj["interpolated"] = True
            steps.append(st_obj)

        weather_contract.append({
            "id": f"blackout_{scn_id.lower()}",
            "description": f"Cleaned station-median 10-min series for {scn_id} (wind dir = toward bearing).",
            "source": "benchmark",
            "steps": steps,
        })
        scenario_counts[scn_id] = {"thermal": len(th_records), "weather": len(wx_records)}

    wx_errs = validate_weather_contract(weather_contract)
    if wx_errs:
        raise ValueError(f"Exported weather.json failed contract validation: {wx_errs}")

    (export_dir / "weather.json").write_text(
        json.dumps(weather_contract, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )

    return {
        "world_path": str(export_dir / "world.json"),
        "weather_path": str(export_dir / "weather.json"),
        "fleet_path": str(export_dir / "fleet.json"),
        "scenarios": scenario_counts,
        "bases": bases_set,
    }
