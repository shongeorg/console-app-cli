import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // E2E polling needs more than Vitest's default 5s; unit tests stay fast.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
