import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
  __arenaNextJsPostgresqlDb?: NodePgDatabase;
};

export function isDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export function getPool(): Pool {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured (running in offline file-backed mode)");
  }
  if (!globalForDb.__arenaNextJsPostgresqlPool) {
    globalForDb.__arenaNextJsPostgresqlPool = new Pool({ connectionString: databaseUrl });
  }
  return globalForDb.__arenaNextJsPostgresqlPool;
}

export function getDb(): NodePgDatabase {
  if (!globalForDb.__arenaNextJsPostgresqlDb) {
    globalForDb.__arenaNextJsPostgresqlDb = drizzle(getPool());
  }
  return globalForDb.__arenaNextJsPostgresqlDb;
}

/** Lazily initialized compatibility exports (do NOT throw at import time without DATABASE_URL). */
export const pool = new Proxy({} as Pool, {
  get(_target, prop) {
    const p = getPool() as unknown as Record<PropertyKey, unknown>;
    const v = p[prop];
    return typeof v === "function" ? v.bind(p) : v;
  },
});

export const db = new Proxy({} as NodePgDatabase, {
  get(_target, prop) {
    const d = getDb() as unknown as Record<PropertyKey, unknown>;
    const v = d[prop];
    return typeof v === "function" ? v.bind(d) : v;
  },
});
