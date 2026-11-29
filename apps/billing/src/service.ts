import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { invoiceActions } from "./actions/invoices.js";
import { planActions } from "./actions/plans.js";
import { subscriptionActions } from "./actions/subscriptions.js";
import { usageActions } from "./actions/usage.js";
import { paymentEvents } from "./events/payment-events.js";

export const billingService: ServiceSchema = {
  name: "billing",
  actions: {
    ...planActions,
    ...subscriptionActions,
    ...usageActions,
    ...invoiceActions,
    ...createHealthActions("billing", { readiness: checkDatabase }),
  },
  events: paymentEvents,
};
