import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ActionSchema, ServiceSchema } from "moleculer";
import { apiKeyActions } from "./actions/api-keys.js";
import { checkRedis, closeRedis, type DependencyCheck } from "./redis.js";

const healthActions = createHealthActions("api-keys");

async function checkDatabaseSafe(): Promise<DependencyCheck> {
  try {
    return { ok: await checkDatabase() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, ...(message ? { error: message.slice(0, 200) } : {}) };
  }
}

export const apiKeysService: ServiceSchema = {
  name: "api-keys",
  actions: {
    ...apiKeyActions,
    health: healthActions.health as ActionSchema,
    async ready() {
      const [database, redis] = await Promise.all([checkDatabaseSafe(), checkRedis()]);
      const ready = database.ok && redis.ok;
      return {
        ready,
        service: "api-keys",
        checks: { database, redis },
        degraded: !ready,
        timestamp: new Date().toISOString(),
      };
    },
  },
  async stopped() {
    closeRedis();
  },
};
