# Fireline World Contract (Schema v1)

The JSON world contract is the **only coupling** between the Python data/ML pipeline (`python/`) and the TypeScript simulation/decision-support engine (`src/lib/fireline/`).

All contract files are written deterministically into `data/export/`.

## Conventions

- Grid size: `64 × 64` cells (`4096` cells total).
- Cell size: `100 m × 100 m` (`1 ha`).
- Time step: `10 min`.
- Flat array layout: length `4096`, index `y * 64 + x`, where `y = 0` is the **north** edge and `x = 0` is the **west** edge.
- Angles: degrees clockwise from north (`0 = N`, `90 = E`, `180 = S`, `270 = W`).
- Wind direction: direction the wind blows **toward** (`90` = wind blowing east).
- Floats: rounded to 4 decimal places.
- Fuel codes: `0` non-burnable, `1` grass, `2` shrub, `3` forest, `4` settlement.

## `data/export/world.json`

```json
{
  "meta": {
    "schema_version": 1,
    "source": "real | synthetic",
    "risk_source": "model | heuristic",
    "grid": 64,
    "cell_m": 100,
    "dt_min": 10,
    "region": "free text or null",
    "bbox_wgs84": [west, south, east, north],
    "generated_at": "ISO-8601",
    "inputs": [{ "name": "file name", "sha256": "..." }],
    "units": { "elevation": "m", "slope": "deg", "wind": "m/s" }
  },
  "layers": {
    "elevation": [/* 4096 floats, m */],
    "fuel_type": [/* 4096 ints in 0..4 */],
    "fuel_load": [/* 4096 floats in 0..1 */],
    "flammability": [/* 4096 floats in 0..1 */],
    "value": [/* 4096 non-negative floats */],
    "risk": [/* 4096 floats in 0..1 */],
    "non_burnable": [/* 4096 ints 0 or 1 */]
  },
  "fuel_names": ["non-burnable", "grass", "shrub", "forest", "settlement"],
  "bases": [[y, x]],
  "settlements": [[y, x, radius]],
  "quality": {
    "datasets": [
      {
        "name": "...",
        "rows_before": 0,
        "rows_after": 0,
        "missing_before": 0,
        "missing_after": 0,
        "duplicates_removed": 0,
        "outliers_flagged": 0,
        "values_imputed": 0
      }
    ]
  }
}
```

### Derived layers computed in TypeScript

`slope` (deg), `aspect` (downslope bearing, deg clockwise from north), and `tan[i*8+k]` (tan of slope from cell `i` to Moore neighbour `k`) are recomputed in TypeScript from `elevation` using the exact same formulas as procedural terrain generation (`src/lib/fireline/world.ts`).

### Risk layer provenance

- `meta.risk_source = "model"`: `layers.risk` contains calibrated ignition probabilities `[0, 1]` produced by `predict_risk_map()` from the trained LightGBM + isotonic calibrator bundle.
- `meta.risk_source = "heuristic"`: `layers.risk` contains a documented heuristic susceptibility index (used when no ignition labels are available).

## `data/export/weather.json`

Array of weather series at 10-minute resolution:

```json
[
  {
    "id": "series_id",
    "description": "free text",
    "source": "real | synthetic",
    "steps": [
      { "t": 0, "speed": 6.0, "dir": 90.0, "temp": 30.0, "rh": 30.0, "interpolated": true }
    ]
  }
]
```

`interpolated` is included only on steps that were interpolated from coarser observations.

## `data/export/history.json` (optional)

Created only when real historical fire footprints exist:

```json
[
  {
    "id": "fire_001",
    "ignitions": [[y, x]],
    "burned_mask": [/* 4096 ints 0 or 1 */],
    "arrival_step": [/* 4096 ints, -1 if never burned */],
    "weather_series": "series_id"
  }
]
```

## Validation

Both languages validate the contract:
- Python: `python/fireline_data/contract.py` (`validate_world_contract`, `validate_weather_contract`).
- TypeScript: `src/lib/fireline/world.ts` (`loadWorld`, `loadWeatherSeries`).
