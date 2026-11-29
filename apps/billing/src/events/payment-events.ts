import { db, usageRecords } from "@finflow/database";
import type { Context, Service } from "moleculer";
import { findSubscription } from "../helpers.js";

export type PaymentCreatedBillingEvent = {
  paymentId?: unknown;
  organizationId?: unknown;
  usageMetric?: unknown;
  description?: unknown;
  context?: unknown;
};

/**
 * Payment events only become billable usage when the producer marks them with
 * `usageMetric`. Unmarked payments (ordinary customer transfers) are ignored.
 */
export const paymentEvents = {
  async "payment.created"(this: Service, ctx: Context<PaymentCreatedBillingEvent>) {
    const payload = ctx.params;
    const usageMetric = typeof payload?.usageMetric === "string" ? payload.usageMetric.trim() : "";
    if (usageMetric.length === 0) {
      this.logger.debug({ paymentId: payload?.paymentId }, "Payment is not billable usage");
      return;
    }
    const organizationId =
      typeof payload.organizationId === "string" ? payload.organizationId : undefined;
    const paymentId = typeof payload.paymentId === "string" ? payload.paymentId : undefined;
    if (!organizationId || !paymentId) {
      this.logger.warn({ paymentId, organizationId }, "Cannot track billable payment usage");
      return;
    }

    const subscription = await findSubscription(organizationId);
    if (!subscription) {
      this.logger.debug({ organizationId }, "No subscription for billable payment usage");
      return;
    }

    await db
      .insert(usageRecords)
      .values({
        organizationId,
        metric: usageMetric,
        quantity: 1,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
        idempotencyKey: `payment:${paymentId}`,
      })
      .onConflictDoNothing({
        target: [usageRecords.organizationId, usageRecords.idempotencyKey],
      });
  },
};
