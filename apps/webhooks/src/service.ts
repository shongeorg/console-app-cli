import { env } from "@finflow/config";
import { checkDatabase } from "@finflow/database";
import { createLogger } from "@finflow/logger";
import { createHealthActions } from "@finflow/shared";
import type { ActionSchema, Service, ServiceSchema } from "moleculer";
import { endpointActions } from "./actions/endpoints.js";
import { webhookBusinessEvents } from "./events/business-events.js";
import { startRelay, stopRelay } from "./relay.js";

const logger = createLogger("webhooks");

const healthActions = createHealthActions("webhooks", {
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
    return {
      status: "ok",
      service: "webhooks",
      nodeID: this.broker.nodeID,
      uptimeSeconds: Number(process.uptime().toFixed(3)),
      timestamp: new Date().toISOString(),
      signature: "HMAC-SHA256",
      relay: {
        pollIntervalMs: env.WEBHOOK_POLL_INTERVAL_MS,
        timeoutMs: env.WEBHOOK_TIMEOUT_MS,
        maxAttempts: env.WEBHOOK_MAX_ATTEMPTS,
        mode: "database_polling",
      },
      note: "Payload secrets are never logged; delivery rows are the durable queue.",
    };
  },
};

export const webhooksService: ServiceSchema = {
  name: "webhooks",
  actions: {
    ...endpointActions,
    ...healthActions,
    health,
  },
  events: webhookBusinessEvents,
  async started() {
    startRelay(logger);
  },
  async stopped() {
    stopRelay();
  },
};
