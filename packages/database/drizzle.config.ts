import { env } from "@lab/config";
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./packages/database/src/schema/index.ts",
  out: "./packages/database/drizzle",
  dbCredentials: { url: env.LAB_DATABASE_URL },
  strict: true,
  verbose: true,
});
