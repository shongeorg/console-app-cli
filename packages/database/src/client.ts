import { env } from "@lab/config";
import { metrics } from "@lab/observability";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgTransaction } from "drizzle-orm/pg-core";
import {
  drizzle,
  type PostgresJsDatabase,
  type PostgresJsQueryResultHKT,
} from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema } from "./schema";

export { schema };

export function createSqlClient() {
  const client = postgres(env.LAB_DATABASE_URL, {
    max: env.LAB_DB_POOL_MAX,
    idle_timeout: 10,
    connect_timeout: 10,
    onnotice: () => {},
  });

  const reserveConnection = client.reserve.bind(client);
  client.reserve = (async () => {
    const start = performance.now();
    const connection = await reserveConnection();
    metrics.dbConnectionWait.observe((performance.now() - start) / 1000);
    return connection;
  }) as typeof client.reserve;

  return client;
}

export const sqlClient = createSqlClient();

export const db = drizzle(sqlClient, { schema });

export type Database = PostgresJsDatabase<typeof schema>;
export type Transaction = PgTransaction<
  PostgresJsQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;
export type DbLike = Database | Transaction;

export async function closeDatabase(): Promise<void> {
  await sqlClient.end({ timeout: 5 });
}
