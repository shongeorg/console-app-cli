import { env } from "@finflow/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { schema } from "./schema/index.js";

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.DATABASE_MAX_CONNECTIONS,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

export const db = drizzle(pool, { schema });

export async function checkDatabase(): Promise<boolean> {
  const result = await pool.query("SELECT 1 AS ok");
  return result.rowCount === 1;
}

export async function closeDatabase(): Promise<void> {
  await pool.end();
}
