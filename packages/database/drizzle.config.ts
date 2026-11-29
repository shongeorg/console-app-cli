import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./packages/database/src/schema/index.ts",
  out: "./packages/database/drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://finflow:finflow@127.0.0.1:5432/finflow",
  },
  strict: true,
  verbose: true,
});
