import { boolean, doublePrecision, integer, jsonb, pgTable, serial, text, timestamp, index } from "drizzle-orm/pg-core";

/** One evaluation batch = one scenario x N seeds x all strategies (same seeds for every strategy). */
export const evalBatches = pgTable("eval_batches", {
  id: serial("id").primaryKey(),
  scenario: text("scenario").notNull(),
  nSeeds: integer("n_seeds").notNull(),
  seedStart: integer("seed_start").notNull(),
  config: jsonb("config").notNull(),
  durationMs: integer("duration_ms").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const evalRuns = pgTable(
  "eval_runs",
  {
    id: serial("id").primaryKey(),
    batchId: integer("batch_id").notNull(),
    scenario: text("scenario").notNull(),
    strategy: text("strategy").notNull(),
    seed: integer("seed").notNull(),
    burnedCells: integer("burned_cells").notNull(),
    burnedHa: doublePrecision("burned_ha").notNull(),
    peakFire: integer("peak_fire").notNull(),
    containmentStep: integer("containment_step").notNull(),
    contained: boolean("contained").notNull(),
    unitsDeployed: integer("units_deployed").notNull(),
    actions: integer("actions").notNull(),
    cellsTreated: integer("cells_treated").notNull(),
    travelKm: doublePrecision("travel_km").notNull(),
    valueLost: doublePrecision("value_lost").notNull(),
    firebreakCells: integer("firebreak_cells").notNull(),
  },
  (t) => [index("eval_runs_batch_idx").on(t.batchId)],
);
