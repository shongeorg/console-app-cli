import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDatabase, db } from "./client.js";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

await migrate(db, { migrationsFolder });
await closeDatabase();

console.log(`Applied migrations from ${migrationsFolder}`);
