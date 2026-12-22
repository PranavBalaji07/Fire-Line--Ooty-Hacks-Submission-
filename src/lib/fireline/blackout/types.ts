export type BlackoutScenarioId = "CAL01" | "BLIND01" | "BLIND02";
export const BLACKOUT_SCENARIOS: readonly BlackoutScenarioId[] = ["CAL01", "BLIND01", "BLIND02"];
export const BLACKOUT_CUTOFFS: readonly number[] = [18, 30, 42, 54, 66];
export const IGNITION_CELL_DATA_ROW = 31;
export const IGNITION_CELL_DATA_COL = 31; // C2015 = 31*64 + 31

export interface ThermalPacket {
  packet_id: string;
  source_id: "DRONE_A" | "DRONE_B" | "SAT_A" | "GROUND_A" | string;
  cell_id: string;
  data_row: number;
  data_col: number;
  engine_row: number;
  engine_col: number;
  event_step: number;
  available_step: number;
  thermal_norm: number;
  unit_pct_converted: boolean;
  quality_hint: number | null;
}

export interface WeatherPacket {
  packet_id: string;
  station_id: string;
  event_step: number;
  available_step: number;
  x_m: number;
  y_m: number;
  wind_speed_ms: number | null;
  wind_from_deg: number | null;
  temp_c: number | null;
  humidity_pct: number | null;
  speed_converted_kmh: boolean;
  flag_speed_masked: boolean;
  flag_dir_masked: boolean;
  flag_temp_masked: boolean;
  flag_rh_masked: boolean;
}

export interface FleetUnitSpec {
  unit_id: string;
  start_cell: string;
  data_row: number;
  data_col: number;
  engine_row: number;
  engine_col: number;
  speed_m_per_min: number;
  cells_per_step: number;
  capacity_cells: number;
  cooldown_min: number;
  cooldown_steps: number;
}

export interface FleetDoc {
  source: "real" | "benchmark" | "synthetic";
  generated_at: string;
  units: FleetUnitSpec[];
}

export interface BlackoutCalibratedConfig {
  burnDuration: number;
  speedScale: number;
  windUncertaintyScale: number;
  obsTempering: number;
  windStepStdDeg: number;
  windStepStdSpeed: number;
  assimMode?: "global" | "local";
  hybridGlobalTemp?: number;
  localTempering?: number;
  priorInflation?: number;
  isolatedInflation?: number;
  coherentSelect?: boolean;
  noReignite?: boolean;
  useSmoothObs?: boolean;
  localSourceWeights?: Record<string, number>;
  calibratedOn: string;
  note: string;
  inSampleScore?: Record<string, unknown>;
  locoCvScore?: Record<string, unknown>;
}

/** Per-cell probabilities in ENGINE row order (y=0 north edge), length 4096. */
export interface CutoffForecast {
  scenarioId: BlackoutScenarioId;
  cutoffStep: number;
  pBurningNow: Float32Array;
  pAffectedNow: Float32Array;
  pNewAffected3: Float32Array;
  pNewAffected6: Float32Array;
  essMean?: number;
  essMin?: number;
  resampleCount?: number;
  fallbackUsed?: boolean;
  runtimeMs?: number;
}

/** Convert engine row <-> data row under row-flip convention. */
export function engineToDataRow(engineRow: number, grid = 64): number {
  return grid - 1 - engineRow;
}
export function dataToEngineRow(dataRow: number, grid = 64): number {
  return grid - 1 - dataRow;
}
export function formatCellId(dataRow: number, dataCol: number, grid = 64): string {
  return `C${String(dataRow * grid + dataCol).padStart(4, "0")}`;
}
