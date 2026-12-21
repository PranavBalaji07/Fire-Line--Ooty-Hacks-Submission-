"""Immutable cleaning functions for every PS1 Blackout CSV (Section 2.1 rules).

Every corrected, masked, or imputed value is flagged with a boolean column.
Input DataFrames are never mutated in place.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd

from .ingest import BlackoutRawData, parse_cell_id


@dataclass
class CleaningStats:
    name: str
    rows_before: int
    rows_after: int
    missing_before: int
    missing_after: int
    duplicates_removed: int
    outliers_flagged: int
    values_imputed: int
    details: dict[str, Any]


@dataclass
class BlackoutCleanedData:
    terrain: pd.DataFrame
    core_weather: pd.DataFrame
    historical_transitions: pd.DataFrame
    weather_packets: pd.DataFrame
    thermal_packets: pd.DataFrame
    resources: pd.DataFrame
    stats: dict[str, CleaningStats]


def _default_cfg() -> dict[str, Any]:
    return {
        "sentinel_value": -999.0,
        "ft_to_m": 0.3048,
        "kmh_to_ms": 1.0 / 3.6,
        "max_valid_wind_ms": 40.0,
        "valid_wind_dir_min": 0.0,
        "valid_wind_dir_max_excl": 360.0,
        "valid_rh_min": 0.0,
        "valid_rh_max": 100.0,
        "valid_thermal_frac_min": 0.0,
        "valid_thermal_frac_max": 1.0,
        "valid_thermal_pct_max": 100.0,
    }


def clean_terrain(df_in: pd.DataFrame, cfg: dict[str, Any] | None = None) -> tuple[pd.DataFrame, CleaningStats]:
    c = {**_default_cfg(), **(cfg or {})}
    df = df_in.copy(deep=True)
    rows_before = len(df)
    missing_before = int(df[["elevation", "fuel_density", "fuel_moisture", "land_cover"]].isna().sum().sum())

    # Assert duplicate cell_id rows are identical before dropping
    dup_mask = df.duplicated(subset=["cell_id"], keep=False)
    dup_cells = int(df.loc[dup_mask, "cell_id"].nunique())
    if dup_cells > 0:
        grouped = df.loc[dup_mask].groupby("cell_id", sort=True)
        for cid, grp in grouped:
            if len(grp.drop_duplicates()) != 1:
                raise ValueError(f"Non-identical duplicate terrain rows for {cid}")
    df = df.drop_duplicates(subset=["cell_id"], keep="first").reset_index(drop=True)
    duplicates_removed = rows_before - len(df)

    # Convert feet -> metres
    elev_unit_ft = df["elevation_unit"].astype(str).str.lower().eq("ft")
    ft_rows_raw = int(df_in["elevation_unit"].astype(str).str.lower().eq("ft").sum())
    df["elevation_m"] = np.where(elev_unit_ft, df["elevation"].astype(float) * c["ft_to_m"], df["elevation"].astype(float))
    df["elevation_converted_ft"] = elev_unit_ft

    # Sentinel -999 -> NaN (flagged)
    sent_fd = df["fuel_density"].astype(float) == c["sentinel_value"]
    sent_fd_raw = int((df_in["fuel_density"].astype(float) == c["sentinel_value"]).sum())
    sent_fm = df["fuel_moisture"].astype(float) == c["sentinel_value"]
    df.loc[sent_fd, "fuel_density"] = np.nan
    df.loc[sent_fm, "fuel_moisture"] = np.nan

    fd_miss = df["fuel_density"].isna()
    fm_miss = df["fuel_moisture"].isna()
    fm_miss_raw = int(df_in["fuel_moisture"].isna().sum())

    # Impute with land-cover median (fallback global median)
    fd_global = float(df["fuel_density"].median())
    fm_global = float(df["fuel_moisture"].median())
    fd_med = df.groupby("land_cover")["fuel_density"].transform("median").fillna(fd_global)
    fm_med = df.groupby("land_cover")["fuel_moisture"].transform("median").fillna(fm_global)

    df["fuel_density_imputed"] = fd_miss
    df["fuel_moisture_imputed"] = fm_miss
    df.loc[fd_miss, "fuel_density"] = fd_med.loc[fd_miss]
    df.loc[fm_miss, "fuel_moisture"] = fm_med.loc[fm_miss]
    df["fuel_density"] = df["fuel_density"].astype(float).clip(0.0, 1.0)
    df["fuel_moisture"] = df["fuel_moisture"].astype(float).clip(0.0, 1.0)

    # Parse row/col
    rc = [parse_cell_id(cid) for cid in df["cell_id"]]
    df["data_row"] = [p[0] for p in rc]
    df["data_col"] = [p[1] for p in rc]
    df["non_burnable"] = df["land_cover"].astype(str).str.lower().eq("rock").astype(int)
    df = df.sort_values(["data_row", "data_col"]).reset_index(drop=True)

    missing_after = int(df[["elevation_m", "fuel_density", "fuel_moisture", "land_cover"]].isna().sum().sum())
    values_imputed = int(fd_miss.sum() + fm_miss.sum())
    rock_rows_raw = int(df_in["land_cover"].astype(str).str.lower().eq("rock").sum())
    rock_unique = int(df["non_burnable"].sum())

    stats = CleaningStats(
        name="core_reference/terrain.csv",
        rows_before=rows_before,
        rows_after=len(df),
        missing_before=missing_before + sent_fd_raw,
        missing_after=missing_after,
        duplicates_removed=duplicates_removed,
        outliers_flagged=int(sent_fd.sum() + sent_fm.sum()),
        values_imputed=values_imputed,
        details={
            "dup_cells": dup_cells,
            "ft_rows_raw": ft_rows_raw,
            "ft_rows_unique": int(elev_unit_ft.sum()),
            "fuel_density_sentinel_raw": sent_fd_raw,
            "fuel_density_sentinel_unique": int(sent_fd.sum()),
            "fuel_moisture_missing_raw": fm_miss_raw,
            "fuel_moisture_missing_unique": int(fm_miss.sum()),
            "rock_rows_raw": rock_rows_raw,
            "rock_unique_cells": rock_unique,
            "elevation_m_min": round(float(df["elevation_m"].min()), 2),
            "elevation_m_max": round(float(df["elevation_m"].max()), 2),
        },
    )
    return df, stats


def clean_core_weather(df_in: pd.DataFrame, cfg: dict[str, Any] | None = None) -> tuple[pd.DataFrame, CleaningStats]:
    c = {**_default_cfg(), **(cfg or {})}
    df = df_in.copy(deep=True)
    rows_before = len(df)
    missing_before = int(df[["wind_speed", "wind_from_deg", "temp_c", "humidity_pct"]].isna().sum().sum())
    kmh_raw = int(df_in["speed_unit"].astype(str).str.lower().eq("km/h").sum())
    ms_raw = int(df_in["speed_unit"].astype(str).str.lower().eq("m/s").sum())
    miss_speed_raw = int(df_in["wind_speed"].isna().sum())

    df = df.drop_duplicates().reset_index(drop=True)
    duplicates_removed = rows_before - len(df)

    is_kmh = df["speed_unit"].astype(str).str.lower().eq("km/h")
    df["wind_speed_ms"] = np.where(is_kmh, df["wind_speed"].astype(float) * c["kmh_to_ms"], df["wind_speed"].astype(float))
    df["speed_converted_kmh"] = is_kmh

    miss_spd = df["wind_speed_ms"].isna()
    df["wind_speed_missing"] = miss_spd
    bad_dir = (df["wind_from_deg"].astype(float) < c["valid_wind_dir_min"]) | (
        df["wind_from_deg"].astype(float) >= c["valid_wind_dir_max_excl"]
    )
    df["wind_dir_invalid"] = bad_dir.fillna(False)
    df.loc[df["wind_dir_invalid"], "wind_from_deg"] = np.nan

    # Impute missing wind speed with per-hour median (fallback global median)
    global_spd = float(df["wind_speed_ms"].median())
    hour_med = df.groupby("hour")["wind_speed_ms"].transform("median").fillna(global_spd)
    df["wind_speed_imputed"] = miss_spd
    df.loc[miss_spd, "wind_speed_ms"] = hour_med.loc[miss_spd]

    missing_after = int(df[["wind_speed_ms", "wind_from_deg", "temp_c", "humidity_pct"]].isna().sum().sum())
    stats = CleaningStats(
        name="core_reference/weather.csv",
        rows_before=rows_before,
        rows_after=len(df),
        missing_before=missing_before,
        missing_after=missing_after,
        duplicates_removed=duplicates_removed,
        outliers_flagged=int(df["wind_dir_invalid"].sum()),
        values_imputed=int(miss_spd.sum()),
        details={
            "kmh_rows_raw": kmh_raw,
            "ms_rows_raw": ms_raw,
            "missing_wind_speed_raw": miss_speed_raw,
            "missing_wind_speed_deduped": int(miss_spd.sum()),
        },
    )
    return df, stats


def clean_historical_transitions(df_in: pd.DataFrame, cfg: dict[str, Any] | None = None) -> tuple[pd.DataFrame, CleaningStats]:
    c = {**_default_cfg(), **(cfg or {})}
    df = df_in.copy(deep=True)
    rows_before = len(df)
    miss_moist_raw = int(df_in["moisture"].isna().sum())
    missing_before = int(df.isna().sum().sum())

    df = df.drop_duplicates().reset_index(drop=True)
    duplicates_removed = rows_before - len(df)

    # Also treat sentinel if present
    sent_m = df["moisture"].astype(float) == c["sentinel_value"]
    df.loc[sent_m, "moisture"] = np.nan
    miss_m = df["moisture"].isna()
    df["moisture_imputed"] = miss_m
    moist_med = float(df["moisture"].median())
    df.loc[miss_m, "moisture"] = moist_med

    missing_after = int(df[["fuel_density", "moisture", "slope_deg", "wind_toward_target_ms", "distance_m", "ignited_next_step"]].isna().sum().sum())
    stats = CleaningStats(
        name="core_reference/historical_transitions.csv",
        rows_before=rows_before,
        rows_after=len(df),
        missing_before=missing_before,
        missing_after=missing_after,
        duplicates_removed=duplicates_removed,
        outliers_flagged=int(sent_m.sum()),
        values_imputed=int(miss_m.sum()),
        details={
            "missing_moisture_raw": miss_moist_raw,
            "missing_moisture_deduped": int(miss_m.sum()),
            "moisture_median_used": round(moist_med, 4),
            "unique_scenarios": int(df["scenario_id"].nunique()),
            "positive_rate": round(float(df["ignited_next_step"].mean()), 4),
        },
    )
    return df, stats


def clean_weather_packets(df_in: pd.DataFrame, cfg: dict[str, Any] | None = None) -> tuple[pd.DataFrame, CleaningStats]:
    c = {**_default_cfg(), **(cfg or {})}
    df = df_in.copy(deep=True)
    rows_before = len(df)

    # Raw audit counters (on original rows)
    sent = c["sentinel_value"]
    raw_sent_spd = int((df_in["wind_speed"].astype(float) == sent).sum())
    raw_sent_dir = int((df_in["wind_from_deg"].astype(float) == sent).sum())
    raw_sent_tmp = int((df_in["temp_c"].astype(float) == sent).sum())
    raw_sent_rh = int((df_in["humidity_pct"].astype(float) == sent).sum())
    raw_kmh = int(df_in["speed_unit"].astype(str).str.lower().eq("km/h").sum())
    raw_ms = int(df_in["speed_unit"].astype(str).str.lower().eq("m/s").sum())
    raw_dir_ge360 = int((df_in["wind_from_deg"].astype(float) >= c["valid_wind_dir_max_excl"]).sum())
    raw_dir_neg = int(((df_in["wind_from_deg"].astype(float) < 0) & (df_in["wind_from_deg"].astype(float) != sent)).sum())
    raw_rh_gt100 = int((df_in["humidity_pct"].astype(float) > c["valid_rh_max"]).sum())
    raw_rh_neg = int(((df_in["humidity_pct"].astype(float) < 0) & (df_in["humidity_pct"].astype(float) != sent)).sum())
    raw_spd_conv = np.where(
        df_in["speed_unit"].astype(str).str.lower().eq("km/h"),
        df_in["wind_speed"].astype(float) * c["kmh_to_ms"],
        df_in["wind_speed"].astype(float),
    )
    raw_spd_spikes = int((raw_spd_conv > c["max_valid_wind_ms"]).sum())
    raw_spd_neg = int(((raw_spd_conv < 0) & (df_in["wind_speed"].astype(float) != sent)).sum())

    missing_before = int(df[["wind_speed", "wind_from_deg", "temp_c", "humidity_pct"]].isna().sum().sum())

    # Dedupe identical packet content (excluding packet_id or exact full row)
    content_cols = [
        "scenario_id", "station_id", "event_step", "available_step", "x_m", "y_m",
        "wind_speed", "speed_unit", "wind_from_deg", "temp_c", "humidity_pct",
    ]
    df = df.drop_duplicates(subset=content_cols, keep="first").reset_index(drop=True)
    duplicates_removed = rows_before - len(df)

    # Unit conversion km/h -> m/s
    is_kmh = df["speed_unit"].astype(str).str.lower().eq("km/h")
    df["wind_speed_ms"] = np.where(is_kmh, df["wind_speed"].astype(float) * c["kmh_to_ms"], df["wind_speed"].astype(float))
    df["speed_converted_kmh"] = is_kmh

    # Sentinel masking (-999 -> NaN)
    sent_spd = df["wind_speed"].astype(float) == sent
    sent_dir = df["wind_from_deg"].astype(float) == sent
    sent_tmp = df["temp_c"].astype(float) == sent
    sent_rh = df["humidity_pct"].astype(float) == sent
    df.loc[sent_spd, "wind_speed_ms"] = np.nan
    df.loc[sent_dir, "wind_from_deg"] = np.nan
    df.loc[sent_tmp, "temp_c"] = np.nan
    df.loc[sent_rh, "humidity_pct"] = np.nan

    # Range validation: REJECT (do NOT wrap) invalid wind_from_deg, speed spikes > 40, humidity out of [0, 100]
    spd_spike = df["wind_speed_ms"] > c["max_valid_wind_ms"]
    spd_neg = df["wind_speed_ms"] < 0
    dir_invalid = (df["wind_from_deg"] < c["valid_wind_dir_min"]) | (df["wind_from_deg"] >= c["valid_wind_dir_max_excl"])
    rh_invalid = (df["humidity_pct"] < c["valid_rh_min"]) | (df["humidity_pct"] > c["valid_rh_max"])

    df["flag_speed_masked"] = (sent_spd | spd_spike | spd_neg).fillna(False)
    df["flag_dir_masked"] = (sent_dir | dir_invalid).fillna(False)
    df["flag_temp_masked"] = sent_tmp.fillna(False)
    df["flag_rh_masked"] = (sent_rh | rh_invalid).fillna(False)

    df.loc[spd_spike | spd_neg, "wind_speed_ms"] = np.nan
    df.loc[dir_invalid, "wind_from_deg"] = np.nan
    df.loc[rh_invalid, "humidity_pct"] = np.nan

    # Keep valid fields of a packet; mark whether any field was missing or invalid
    any_bad = (
        df["wind_speed_ms"].isna()
        | df["wind_from_deg"].isna()
        | df["temp_c"].isna()
        | df["humidity_pct"].isna()
    )
    df["any_field_invalid_or_missing"] = any_bad
    df["latency_steps"] = df["available_step"].astype(int) - df["event_step"].astype(int)

    outliers_flagged = int(
        (sent_spd | spd_spike | spd_neg).sum()
        + (sent_dir | dir_invalid).sum()
        + sent_tmp.sum()
        + (sent_rh | rh_invalid).sum()
    )
    missing_after = int(df[["wind_speed_ms", "wind_from_deg", "temp_c", "humidity_pct"]].isna().sum().sum())

    # Raw any-invalid count for comparison with Section 2.1 ("871 of 4,087")
    raw_any_bad = (
        df_in["wind_speed"].isna()
        | df_in["wind_from_deg"].isna()
        | df_in["temp_c"].isna()
        | df_in["humidity_pct"].isna()
        | (df_in["wind_speed"].astype(float) == sent)
        | (df_in["wind_from_deg"].astype(float) == sent)
        | (df_in["temp_c"].astype(float) == sent)
        | (df_in["humidity_pct"].astype(float) == sent)
        | (raw_spd_conv > c["max_valid_wind_ms"])
        | (raw_spd_conv < 0)
        | (df_in["wind_from_deg"].astype(float) < 0)
        | (df_in["wind_from_deg"].astype(float) >= 360)
        | (df_in["humidity_pct"].astype(float) < 0)
        | (df_in["humidity_pct"].astype(float) > 100)
    )

    stats = CleaningStats(
        name="weather_packets.csv",
        rows_before=rows_before,
        rows_after=len(df),
        missing_before=missing_before,
        missing_after=missing_after,
        duplicates_removed=duplicates_removed,
        outliers_flagged=outliers_flagged,
        values_imputed=0,
        details={
            "kmh_rows_raw": raw_kmh,
            "ms_rows_raw": raw_ms,
            "sentinel_speed_raw": raw_sent_spd,
            "sentinel_dir_raw": raw_sent_dir,
            "sentinel_temp_raw": raw_sent_tmp,
            "sentinel_rh_raw": raw_sent_rh,
            "dir_ge360_raw": raw_dir_ge360,
            "dir_neg_non_sentinel_raw": raw_dir_neg,
            "speed_spikes_gt40_raw": raw_spd_spikes,
            "speed_neg_non_sentinel_raw": raw_spd_neg,
            "rh_gt100_raw": raw_rh_gt100,
            "rh_neg_non_sentinel_raw": raw_rh_neg,
            "any_field_bad_raw": int(raw_any_bad.sum()),
            "any_field_bad_deduped": int(any_bad.sum()),
            "latency_median": float(df["latency_steps"].median()),
            "latency_p90": float(np.percentile(df["latency_steps"], 90)),
            "latency_max": int(df["latency_steps"].max()),
        },
    )
    return df, stats


def clean_thermal_packets(df_in: pd.DataFrame, cfg: dict[str, Any] | None = None) -> tuple[pd.DataFrame, CleaningStats]:
    c = {**_default_cfg(), **(cfg or {})}
    df = df_in.copy(deep=True)
    rows_before = len(df)
    sent = c["sentinel_value"]

    raw_frac_rows = int(df_in["thermal_unit"].astype(str).str.lower().eq("fraction").sum())
    raw_pct_rows = int(df_in["thermal_unit"].astype(str).str.lower().eq("pct").sum())
    raw_nan = int(df_in["thermal_value"].isna().sum())
    raw_sent = int((df_in["thermal_value"].astype(float) == sent).sum())
    raw_other_neg = int(((df_in["thermal_value"].astype(float) < 0) & (df_in["thermal_value"].astype(float) != sent)).sum())
    is_pct_raw = df_in["thermal_unit"].astype(str).str.lower().eq("pct")
    raw_over_frac = int(((~is_pct_raw) & (df_in["thermal_value"].astype(float) > c["valid_thermal_frac_max"])).sum())
    raw_over_pct = int((is_pct_raw & (df_in["thermal_value"].astype(float) > c["valid_thermal_pct_max"])).sum())

    # Dedupe identical content rows
    content_cols = [
        "scenario_id", "source_id", "cell_id", "event_step", "available_step",
        "thermal_value", "thermal_unit", "quality_hint",
    ]
    df = df.drop_duplicates(subset=content_cols, keep="first").reset_index(drop=True)
    duplicates_removed = rows_before - len(df)

    # Normalise pct -> fraction
    is_pct = df["thermal_unit"].astype(str).str.lower().eq("pct")
    val_raw = df["thermal_value"].astype(float)
    df["flag_unit_pct_converted"] = is_pct
    df["flag_sentinel"] = val_raw == sent
    df["flag_nan"] = val_raw.isna()
    df["flag_negative"] = (val_raw < 0) & (val_raw != sent)
    df["flag_over_range"] = ((~is_pct) & (val_raw > c["valid_thermal_frac_max"])) | (
        is_pct & (val_raw > c["valid_thermal_pct_max"])
    )

    corrupt = df["flag_sentinel"] | df["flag_nan"] | df["flag_negative"] | df["flag_over_range"]
    outliers_flagged = int((df["flag_sentinel"] | df["flag_negative"] | df["flag_over_range"]).sum())

    df_clean = df.loc[~corrupt].copy().reset_index(drop=True)
    val_clean = df_clean["thermal_value"].astype(float)
    df_clean["thermal_norm"] = np.where(df_clean["flag_unit_pct_converted"], val_clean / 100.0, val_clean)
    df_clean["thermal_norm"] = df_clean["thermal_norm"].clip(0.0, 1.0)
    df_clean["latency_steps"] = df_clean["available_step"].astype(int) - df_clean["event_step"].astype(int)

    stats = CleaningStats(
        name="thermal_packets.csv",
        rows_before=rows_before,
        rows_after=len(df_clean),
        missing_before=raw_nan + raw_sent,
        missing_after=0,
        duplicates_removed=duplicates_removed,
        outliers_flagged=outliers_flagged,
        values_imputed=0,
        details={
            "fraction_rows_raw": raw_frac_rows,
            "pct_rows_raw": raw_pct_rows,
            "nan_raw": raw_nan,
            "sentinel_raw": raw_sent,
            "other_negative_raw": raw_other_neg,
            "over_range_fraction_raw": raw_over_frac,
            "over_range_pct_raw": raw_over_pct,
            "dropped_corrupt_deduped": int(corrupt.sum()),
            "latency_median": float(df_clean["latency_steps"].median()),
            "latency_p90": float(np.percentile(df_clean["latency_steps"], 90)),
            "latency_max": int(df_clean["latency_steps"].max()),
        },
    )
    return df_clean, stats


def clean_blackout_all(raw: BlackoutRawData, cfg: dict[str, Any] | None = None) -> BlackoutCleanedData:
    terrain, st_ter = clean_terrain(raw.terrain, cfg)
    core_wx, st_cwx = clean_core_weather(raw.core_weather, cfg)
    hist, st_hist = clean_historical_transitions(raw.historical_transitions, cfg)
    wx_pkt, st_wxp = clean_weather_packets(raw.weather_packets, cfg)
    th_pkt, st_thp = clean_thermal_packets(raw.thermal_packets, cfg)

    res = raw.resources.copy(deep=True)
    res["cells_per_step"] = res["speed_m_per_min"].astype(float) * 10.0 / 100.0
    res["cooldown_steps"] = res["cooldown_min"].astype(float) / 10.0
    st_res = CleaningStats(
        name="core_reference/resources.csv",
        rows_before=len(res),
        rows_after=len(res),
        missing_before=int(res.isna().sum().sum()),
        missing_after=0,
        duplicates_removed=0,
        outliers_flagged=0,
        values_imputed=0,
        details={"units": len(res)},
    )
    return BlackoutCleanedData(
        terrain=terrain,
        core_weather=core_wx,
        historical_transitions=hist,
        weather_packets=wx_pkt,
        thermal_packets=th_pkt,
        resources=res,
        stats={
            "terrain": st_ter,
            "core_weather": st_cwx,
            "historical_transitions": st_hist,
            "weather_packets": st_wxp,
            "thermal_packets": st_thp,
            "resources": st_res,
        },
    )
