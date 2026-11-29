import { env } from "@finflow/config";
import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ActionSchema, Service, ServiceSchema } from "moleculer";
import { notificationActions } from "./actions/notifications.js";
import { localEmailAdapter } from "./adapters/email.js";
import { notificationBusinessEvents } from "./events/business-events.js";

const healthActions = createHealthActions("notifications", {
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
      service: "notifications",
      nodeID: this.broker.nodeID,
      uptimeSeconds: Number(process.uptime().toFixed(3)),
      timestamp: new Date().toISOString(),
      channels: {
        in_app: { mode: "database" },
        email: {
          mode: localEmailAdapter.mode,
          externalProvider: false,
          from: env.NOTIFICATIONS_FROM,
          note: "Emails are written to the structured log as sent_local_log; no external provider is used.",
        },
      },
    };
  },
};

export const notificationsService: ServiceSchema = {
  name: "notifications",
  actions: {
    ...notificationActions,
    ...healthActions,
    health,
  },
  events: notificationBusinessEvents,
};
