import { db, invoices, subscriptions } from "@finflow/database";
import { AppError, conflict, notFound, recordAudit } from "@finflow/shared";
import { and, eq, inArray, lte } from "drizzle-orm";
import type { Context } from "moleculer";
import {
  addInterval,
  emitSubscriptionChanged,
  insertSubscriptionChanged,
  isInternal,
  requirePlan,
  requireSubscription,
  type SubscriptionChange,
  scopedOrganization,
  viewInvoice,
  viewSubscription,
} from "../helpers.js";
import {
  changePlanSchema,
  renewDueSchema,
  subscribeSchema,
  subscriptionByIdSchema,
  subscriptionParamsSchema,
} from "../schemas.js";

const DAY_MS = 24 * 60 * 60 * 1000;
type SubscriptionRow = typeof subscriptions.$inferSelect;

function trialWindow(now: Date, trialDays: number, interval: string) {
  const trialEndsAt = trialDays > 0 ? new Date(now.getTime() + trialDays * DAY_MS) : null;
  return {
    status: trialEndsAt ? "trialing" : "active",
    trialEndsAt,
    currentPeriodStart: now,
    currentPeriodEnd: trialEndsAt ?? addInterval(now, interval),
  };
}

async function notifySubscriptionChange(
  ctx: Context,
  subscription: SubscriptionRow,
  change: SubscriptionChange,
  metadata: Record<string, unknown>,
): Promise<void> {
  await recordAudit(ctx, {
    action: `billing.subscription.${change}`,
    targetType: "subscription",
    targetId: subscription.id,
    organizationId: subscription.organizationId,
    metadata,
  });
  await emitSubscriptionChanged(ctx, subscription, change, metadata);
}

export const subscriptionActions = {
  async subscribe(ctx: Context) {
    const input = subscribeSchema.parse(ctx.params);
    const organizationId = await scopedOrganization(ctx, input.organizationId, "admin");
    const plan = await requirePlan(input.planCode, true);
    const now = new Date();
    const window = trialWindow(now, input.trialDays ?? plan.trialDays, plan.interval);

    const subscription = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(subscriptions)
        .values({
          organizationId,
          planCode: plan.code,
          ...window,
          cancelAtPeriodEnd: "false",
          canceledAt: null,
        })
        .onConflictDoUpdate({
          target: subscriptions.organizationId,
          set: {
            planCode: plan.code,
            ...window,
            cancelAtPeriodEnd: "false",
            canceledAt: null,
            updatedAt: now,
          },
        })
        .returning();
      const row = inserted[0];
      if (!row) throw new AppError("INTERNAL", "Unable to create subscription", 500);
      await insertSubscriptionChanged(tx, row, "subscribed", { planCode: plan.code });
      return row;
    });

    await notifySubscriptionChange(ctx, subscription, "subscribed", {
      planCode: plan.code,
      status: subscription.status,
      trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
    });
    return viewSubscription(subscription);
  },

  async getSubscription(ctx: Context) {
    const params = ctx.params as Record<string, unknown>;
    if (typeof params.organizationId === "string") {
      const input = subscriptionParamsSchema.parse(params);
      // A client-supplied organizationId is only a scope hint; membership is
      // resolved server-side before reading another tenant's subscription.
      const organizationId = await scopedOrganization(ctx, input.organizationId);
      return viewSubscription(await requireSubscription(organizationId));
    }
    const { id } = subscriptionByIdSchema.parse(params);
    const rows = await db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1);
    const subscription = rows[0];
    if (!subscription) throw notFound("Subscription");
    await scopedOrganization(ctx, subscription.organizationId);
    return viewSubscription(subscription);
  },

  async changePlan(ctx: Context) {
    const input = changePlanSchema.parse(ctx.params);
    const organizationId = await scopedOrganization(ctx, input.organizationId, "admin");
    const plan = await requirePlan(input.planCode, true);
    const current = await requireSubscription(organizationId);
    if (current.planCode === plan.code) {
      throw conflict("Organization is already subscribed to this plan");
    }

    const now = new Date();
    const stillTrialing =
      current.status === "trialing" &&
      current.trialEndsAt !== null &&
      current.trialEndsAt.getTime() > now.getTime();
    const trialEndsAt = stillTrialing ? current.trialEndsAt : null;
    const periodEnd = trialEndsAt ?? addInterval(now, plan.interval);

    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(subscriptions)
        .set({
          planCode: plan.code,
          status: stillTrialing ? "trialing" : "active",
          trialEndsAt,
          currentPeriodStart: stillTrialing ? current.currentPeriodStart : now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: "false",
          canceledAt: null,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, current.id))
        .returning();
      const row = rows[0];
      if (!row) throw notFound("Subscription");
      await insertSubscriptionChanged(tx, row, "plan_changed", { planCode: plan.code });
      return row;
    });

    await notifySubscriptionChange(ctx, updated, "plan_changed", {
      fromPlanCode: current.planCode,
      toPlanCode: plan.code,
      status: updated.status,
    });
    return viewSubscription(updated);
  },

  async cancelSubscription(ctx: Context) {
    const input = subscriptionParamsSchema.parse(ctx.params);
    const organizationId = await scopedOrganization(ctx, input.organizationId, "admin");
    const current = await requireSubscription(organizationId);
    if (current.status === "canceled") throw conflict("Subscription is already canceled");
    if (current.cancelAtPeriodEnd === "true") {
      throw conflict("Subscription is already scheduled for cancellation");
    }

    const now = new Date();
    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(subscriptions)
        .set({ cancelAtPeriodEnd: "true", canceledAt: null, updatedAt: now })
        .where(eq(subscriptions.id, current.id))
        .returning();
      const row = rows[0];
      if (!row) throw notFound("Subscription");
      await insertSubscriptionChanged(tx, row, "cancel_scheduled", {
        periodEnd: row.currentPeriodEnd.toISOString(),
      });
      return row;
    });

    await notifySubscriptionChange(ctx, updated, "cancel_scheduled", {
      periodEnd: updated.currentPeriodEnd.toISOString(),
    });
    return viewSubscription(updated);
  },

  async renewDue(ctx: Context) {
    const input = renewDueSchema.parse(ctx.params ?? {});
    const now = input.now ? new Date(input.now) : new Date();
    let organizationId: string | undefined;
    if (input.organizationId !== undefined) {
      organizationId = await scopedOrganization(ctx, input.organizationId, "admin");
    } else if (!isInternal(ctx)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "organizationId is required for client-initiated renewal",
        400,
      );
    }

    const due = await db
      .select()
      .from(subscriptions)
      .where(
        and(
          inArray(subscriptions.status, ["active", "trialing"]),
          lte(subscriptions.currentPeriodEnd, now),
          organizationId ? eq(subscriptions.organizationId, organizationId) : undefined,
        ),
      )
      .orderBy(subscriptions.currentPeriodEnd);

    type Renewal = {
      subscription: ReturnType<typeof viewSubscription>;
      invoice: ReturnType<typeof viewInvoice>;
    };
    const renewed: Renewal[] = [];
    const canceled: Array<ReturnType<typeof viewSubscription>> = [];

    for (const subscription of due) {
      const plan = await requirePlan(subscription.planCode);
      const periodStart = subscription.currentPeriodEnd;
      const periodEnd = addInterval(periodStart, plan.interval);

      if (subscription.cancelAtPeriodEnd === "true") {
        const row = await db.transaction(async (tx) => {
          const rows = await tx
            .update(subscriptions)
            .set({ status: "canceled", canceledAt: now, updatedAt: now })
            .where(
              and(
                eq(subscriptions.id, subscription.id),
                eq(subscriptions.currentPeriodEnd, periodStart),
              ),
            )
            .returning();
          const updated = rows[0];
          if (updated) {
            await insertSubscriptionChanged(tx, updated, "canceled", {
              periodEnd: periodEnd.toISOString(),
            });
          }
          return updated;
        });
        if (row) {
          await notifySubscriptionChange(ctx, row, "canceled", {
            periodEnd: periodEnd.toISOString(),
          });
          canceled.push(viewSubscription(row));
        }
        continue;
      }

      const result = await db.transaction(async (tx) => {
        const number = `INV-${subscription.id}-${periodStart.getTime()}`;
        const inserted = await tx
          .insert(invoices)
          .values({
            organizationId: subscription.organizationId,
            subscriptionId: subscription.id,
            number,
            amountMinor: plan.priceMinor,
            currency: plan.currency,
            status: "draft",
            periodStart,
            periodEnd,
          })
          .onConflictDoNothing({ target: invoices.number })
          .returning();
        const invoice =
          inserted[0] ??
          (await tx.select().from(invoices).where(eq(invoices.number, number)).limit(1))[0];
        if (!invoice) throw new AppError("INTERNAL", "Unable to create renewal invoice", 500);

        const advanced = await tx
          .update(subscriptions)
          .set({
            status: "active",
            trialEndsAt: null,
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            updatedAt: now,
          })
          .where(
            and(
              eq(subscriptions.id, subscription.id),
              eq(subscriptions.currentPeriodEnd, periodStart),
            ),
          )
          .returning();
        const row = advanced[0];
        if (row) {
          await insertSubscriptionChanged(tx, row, "renewed", {
            invoiceId: invoice.id,
            periodStart: periodStart.toISOString(),
            periodEnd: periodEnd.toISOString(),
          });
        }
        return { invoice, subscription: row };
      });

      if (result.subscription) {
        await notifySubscriptionChange(ctx, result.subscription, "renewed", {
          invoiceId: result.invoice.id,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
        });
        renewed.push({
          subscription: viewSubscription(result.subscription),
          invoice: viewInvoice(result.invoice),
        });
      }
    }

    return {
      processedAt: now.toISOString(),
      renewed,
      canceled,
      skipped: due.length - renewed.length - canceled.length,
    };
  },
};
