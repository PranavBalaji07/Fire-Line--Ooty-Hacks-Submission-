"""Shared schema validator for Fireline's JSON world contract (v1)."""
from __future__ import annotations

import math
from typing import Any

SCHEMA_VERSION = 1
GRID = 64
N_CELLS = GRID * GRID
CELL_M = 100
DT_MIN = 10
FUEL_NAMES = ["non-burnable", "grass", "shrub", "forest", "settlement"]
REQUIRED_LAYERS = (
    "elevation",
    "fuel_type",
    "fuel_load",
    "flammability",
    "value",
    "risk",
    "non_burnable",
)


def _is_finite_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def validate_world_contract(doc: dict[str, Any]) -> list[str]:
    """Validate a world.json document and return a list of errors (empty = valid)."""
    errs: list[str] = []
    if not isinstance(doc, dict):
        return ["root must be a JSON object"]

    meta = doc.get("meta")
    if not isinstance(meta, dict):
        errs.append("missing or invalid 'meta' object")
    else:
        if meta.get("schema_version") != SCHEMA_VERSION:
            errs.append(f"meta.schema_version must be {SCHEMA_VERSION}")
        if meta.get("source") not in ("real", "benchmark", "synthetic"):
            errs.append("meta.source must be 'real', 'benchmark', or 'synthetic'")
        if meta.get("risk_source") not in ("model", "heuristic"):
            errs.append("meta.risk_source must be 'model' or 'heuristic'")
        if meta.get("grid") != GRID:
            errs.append(f"meta.grid must be {GRID}")
        if meta.get("cell_m") != CELL_M:
            errs.append(f"meta.cell_m must be {CELL_M}")
        if meta.get("dt_min") != DT_MIN:
            errs.append(f"meta.dt_min must be {DT_MIN}")
        bbox = meta.get("bbox_wgs84")
        if (
            not isinstance(bbox, list)
            or len(bbox) != 4
            or not all(_is_finite_num(x) for x in bbox)
        ):
            errs.append("meta.bbox_wgs84 must be [west, south, east, north]")
        if not isinstance(meta.get("generated_at"), str) or not meta.get("generated_at"):
            errs.append("meta.generated_at must be a non-empty ISO-8601 string")
        inputs = meta.get("inputs")
        if not isinstance(inputs, list):
            errs.append("meta.inputs must be a list")
        else:
            for idx, item in enumerate(inputs):
                if (
                    not isinstance(item, dict)
                    or not isinstance(item.get("name"), str)
                    or not isinstance(item.get("sha256"), str)
                ):
                    errs.append(f"meta.inputs[{idx}] must have string name and sha256")
        if not isinstance(meta.get("units"), dict):
            errs.append("meta.units must be an object")

    layers = doc.get("layers")
    if not isinstance(layers, dict):
        errs.append("missing or invalid 'layers' object")
    else:
        for name in REQUIRED_LAYERS:
            arr = layers.get(name)
            if not isinstance(arr, list):
                errs.append(f"layers.{name} must be a list")
                continue
            if len(arr) != N_CELLS:
                errs.append(f"layers.{name} must have length {N_CELLS}, got {len(arr)}")
                continue
            if not all(_is_finite_num(v) for v in arr):
                errs.append(f"layers.{name} contains non-finite values")
                continue
            if name in ("fuel_load", "flammability", "risk"):
                if any(v < 0.0 or v > 1.0 for v in arr):
                    errs.append(f"layers.{name} values must be in [0, 1]")
            elif name == "fuel_type":
                if any(not isinstance(v, int) or isinstance(v, bool) or v < 0 or v > 4 for v in arr):
                    errs.append("layers.fuel_type must contain integers in [0, 4]")
            elif name == "non_burnable":
                if any(v not in (0, 1) for v in arr):
                    errs.append("layers.non_burnable must contain 0 or 1")
            elif name == "value" and any(v < 0.0 for v in arr):
                errs.append("layers.value must be non-negative")

        # Optional layer introduced for real datasets with static fuel moisture
        if "fuel_moisture" in layers:
            fm = layers["fuel_moisture"]
            if not isinstance(fm, list) or len(fm) != N_CELLS:
                errs.append(f"layers.fuel_moisture must have length {N_CELLS}")
            elif not all(_is_finite_num(v) for v in fm):
                errs.append("layers.fuel_moisture contains non-finite values")
            elif any(v < 0.0 or v > 1.0 for v in fm):
                errs.append("layers.fuel_moisture values must be in [0, 1]")

    fuel_names = doc.get("fuel_names")
    if fuel_names != FUEL_NAMES:
        errs.append(f"fuel_names must equal {FUEL_NAMES}")

    bases = doc.get("bases")
    if not isinstance(bases, list) or len(bases) < 1:
        errs.append("bases must be a non-empty list of [y, x]")
    else:
        for idx, pt in enumerate(bases):
            if (
                not isinstance(pt, list)
                or len(pt) != 2
                or not all(isinstance(v, int) and 0 <= v < GRID for v in pt)
            ):
                errs.append(f"bases[{idx}] must be [y, x] integers in [0, {GRID - 1}]")
            elif (
                isinstance(layers, dict)
                and isinstance(layers.get("fuel_type"), list)
                and len(layers["fuel_type"]) == N_CELLS
                and layers["fuel_type"][pt[0] * GRID + pt[1]] == 0
            ):
                errs.append(f"bases[{idx}]={pt} is on non-burnable fuel")

    settlements = doc.get("settlements")
    if not isinstance(settlements, list):
        errs.append("settlements must be a list of [y, x, radius]")
    else:
        for idx, pt in enumerate(settlements):
            if (
                not isinstance(pt, list)
                or len(pt) != 3
                or not all(isinstance(v, int) for v in pt)
                or not (0 <= pt[0] < GRID and 0 <= pt[1] < GRID and pt[2] >= 0)
            ):
                errs.append(f"settlements[{idx}] must be [y, x, radius] integers")

    quality = doc.get("quality")
    if not isinstance(quality, dict) or not isinstance(quality.get("datasets"), list):
        errs.append("quality.datasets must be a list")

    return errs


def validate_weather_contract(doc: Any) -> list[str]:
    """Validate weather.json (array of weather series at 10-minute resolution)."""
    errs: list[str] = []
    if not isinstance(doc, list) or len(doc) == 0:
        return ["weather.json must be a non-empty array"]
    for i, entry in enumerate(doc):
        if not isinstance(entry, dict):
            errs.append(f"weather[{i}] must be an object")
            continue
        if not isinstance(entry.get("id"), str) or not entry["id"]:
            errs.append(f"weather[{i}].id must be a non-empty string")
        if entry.get("source") not in ("real", "benchmark", "synthetic"):
            errs.append(f"weather[{i}].source must be 'real', 'benchmark', or 'synthetic'")
        steps = entry.get("steps")
        if not isinstance(steps, list) or len(steps) == 0:
            errs.append(f"weather[{i}].steps must be a non-empty list")
            continue
        for j, st in enumerate(steps):
            if not isinstance(st, dict):
                errs.append(f"weather[{i}].steps[{j}] must be an object")
                continue
            for key in ("t", "speed", "dir", "temp", "rh"):
                if not _is_finite_num(st.get(key)):
                    errs.append(f"weather[{i}].steps[{j}].{key} must be finite numeric")
            if _is_finite_num(st.get("speed")) and st["speed"] < 0:
                errs.append(f"weather[{i}].steps[{j}].speed must be >= 0")
            if _is_finite_num(st.get("rh")) and not (0 <= st["rh"] <= 100):
                errs.append(f"weather[{i}].steps[{j}].rh must be in [0, 100]")
    return errs
