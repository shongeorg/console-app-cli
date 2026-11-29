import { env } from "@lab/config";

export type SqlRow = Record<string, unknown>;
export type SqlQuery = (text: string, values?: unknown[]) => Promise<SqlRow[]>;

type UnsafeClient = {
  unsafe: (text: string, values?: unknown[]) => PromiseLike<unknown>;
};

function apiDatabaseUrl(): string {
  const url = new URL(env.LAB_DATABASE_URL);
  url.searchParams.set("application_name", "lab_api_bun");
  return url.toString();
}

let pool: Bun.SQL | null = null;

/**
 * The single PostgreSQL pool used by the API process. It is created on first
 * use, so importing a Drizzle module never opens a second pool by accident.
 */
export function getApiSql(): Bun.SQL {
  if (!pool) {
    pool = new Bun.SQL(apiDatabaseUrl(), {
      max: env.LAB_DB_POOL_MAX,
      idleTimeout: 10,
      connectionTimeout: 10,
    });
  }
  return pool;
}

export function queryFactory(client: UnsafeClient): SqlQuery {
  return async (text, values = []) => (await client.unsafe(text, values)) as SqlRow[];
}

export function queryApi(text: string, values: unknown[] = []): Promise<SqlRow[]> {
  return queryFactory(getApiSql())(text, values);
}

export function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

export async function closeApiSql(): Promise<void> {
  if (!pool) return;
  await pool.close();
  pool = null;
}
