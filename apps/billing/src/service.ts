import { env } from "@finflow/config";
import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { Service, ServiceSchema } from "moleculer";
import { invoiceActions } from "./actions/invoices.js";
import { planActions } from "./actions/plans.js";
import { subscriptionActions } from "./actions/subscriptions.js";
import { usageActions } from "./actions/usage.js";
import { paymentEvents } from "./events/payment-events.js";
import { closeBillingRedis } from "./redis.js";

let reconcileTimer: NodeJS.Timeout | undefined;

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
  async started(this: Service) {
    reconcileTimer = setInterval(() => {
      void this.broker
        .call("billing.reconcileUsage", {}, { meta: { internal: true } })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn({ error: message }, "Quota reconciliation failed");
        });
    }, env.QUOTA_RECONCILE_INTERVAL_MS);
    reconcileTimer.unref?.();
  },
  async stopped() {
    if (reconcileTimer) clearInterval(reconcileTimer);
    reconcileTimer = undefined;
    closeBillingRedis();
  },
};
