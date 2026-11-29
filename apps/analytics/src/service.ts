import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { analyticsActions } from "./actions/analytics.js";
import { analyticsEvents } from "./events/domain-events.js";

export const analyticsService: ServiceSchema = {
  name: "analytics",
  actions: {
    ...analyticsActions,
    ...createHealthActions("analytics", { readiness: checkDatabase }),
  },
  events: analyticsEvents,
};
