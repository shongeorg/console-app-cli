import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "@lab/config";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, sqlClient } from "./client";
import { closeDynamo, ensureDynamoTables } from "./dynamodb";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(here, "../drizzle");

try {
  // SQL timing diagnostics for load investigations. The extension requires
  // pg_stat_statements to be preloaded by the Postgres server.
  await sqlClient`CREATE EXTENSION IF NOT EXISTS pg_stat_statements`;
  await migrate(db, { migrationsFolder });
  await ensureDynamoTables();
  console.log(
    JSON.stringify({
      ok: true,
      migrationsFolder,
      database: "lab_dev",
      dynamoEndpoint: env.LAB_DYNAMODB_ENDPOINT,
    }),
  );
} finally {
  await sqlClient.end({ timeout: 5 });
  await closeDynamo();
}
