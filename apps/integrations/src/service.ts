import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ActionSchema, Service, ServiceSchema } from "moleculer";
import { integrationActions } from "./actions/integrations.js";
import { providerRegistry } from "./adapters/provider.js";

const healthActions = createHealthActions("integrations", {
  readiness: async () => {
    try {
      return await checkDatabase();
    } catch {
      return false;
    }
  },
});

const health: ActionSchema = {
  async handler(this: Service) {
    const adapters = providerRegistry.list();
    return {
      status: "ok",
      service: "integrations",
      nodeID: this.broker.nodeID,
      uptimeSeconds: Number(process.uptime().toFixed(3)),
      timestamp: new Date().toISOString(),
      adapters,
      sandboxOnly: adapters.every((adapter) => adapter.mode === "sandbox"),
      realMoneyMovement: adapters.some((adapter) => adapter.realMoneyMovement),
      note: "Only local sandbox adapters are registered; no real payment provider is integrated.",
    };
  },
};

export const integrationsService: ServiceSchema = {
  name: "integrations",
  actions: {
    ...integrationActions,
    ...healthActions,
    health,
  },
};
