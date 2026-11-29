import { db, usageRecords } from "@finflow/database";
import { AppError, assertInternalCall, notFound } from "@finflow/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Context } from "moleculer";
import {
  currentPeriodBounds,
  endOfUtcMonth,
  findSubscription,
  requirePlan,
  scopedOrganization,
  startOfUtcMonth,
  sumUsage,
  viewUsage,
} from "../helpers.js";
import { checkLimitSchema, getUsageSchema, recordUsageSchema } from "../schemas.js";

export const usageActions = {
  async recordUsage(ctx: Context) {
    const input = recordUsageSchema.parse(ctx.params);
    const organizationId = await scopedOrganization(ctx, input.organizationId, "admin");
    const subscription = await findSubscription(organizationId);
    if (!subscription) throw notFound("Subscription");

    const now = new Date();
    const { periodStart, periodEnd } = currentPeriodBounds(
      input.periodStart ? new Date(input.periodStart) : subscription.currentPeriodStart,
      input.periodEnd ? new Date(input.periodEnd) : subscription.currentPeriodEnd,
      now,
    );

    const inserted = await db
      .insert(usageRecords)
      .values({
        organizationId,
        metric: input.metric,
        quantity: input.quantity,
        periodStart,
        periodEnd,
        idempotencyKey: input.idempotencyKey,
      })
      .onConflictDoNothing({
        target: [usageRecords.organizationId, usageRecords.idempotencyKey],
      })
      .returning();
    const record = inserted[0];
    if (record) return viewUsage(record);

    const existing = await db
      .select()
      .from(usageRecords)
      .where(
        and(
          eq(usageRecords.organizationId, organizationId),
          eq(usageRecords.idempotencyKey, input.idempotencyKey),
        ),
      )
      .limit(1);
    const replayed = existing[0];
    if (!replayed) throw new AppError("INTERNAL", "Idempotent usage insert failed", 500);
    return viewUsage(replayed, true);
  },

  async getUsage(ctx: Context) {
    const input = getUsageSchema.parse(ctx.params);
    const organizationId = await scopedOrganization(ctx, input.organizationId);
    const subscription = await findSubscription(organizationId);
    const now = new Date();
    const { periodStart, periodEnd } = currentPeriodBounds(
      input.periodStart
        ? new Date(input.periodStart)
        : (subscription?.currentPeriodStart ?? startOfUtcMonth(now)),
      input.periodEnd
        ? new Date(input.periodEnd)
        : (subscription?.currentPeriodEnd ?? endOfUtcMonth(now)),
      now,
    );

    const conditions = [
      eq(usageRecords.organizationId, organizationId),
      gte(usageRecords.periodStart, periodStart),
      lt(usageRecords.periodStart, periodEnd),
    ];
    if (input.metric !== undefined) {
      conditions.push(eq(usageRecords.metric, input.metric));
    }

    const rows = await db
      .select({
        metric: usageRecords.metric,
        quantity: sql<string>`sum(${usageRecords.quantity})`,
      })
      .from(usageRecords)
      .where(and(...conditions))
      .groupBy(usageRecords.metric)
      .orderBy(usageRecords.metric);

    const plan = subscription ? await requirePlan(subscription.planCode) : undefined;
    return {
      organizationId,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      items: rows.map((row) => ({
        metric: row.metric,
        quantity: Number(row.quantity),
        limit: plan?.limits[row.metric] ?? null,
      })),
    };
  },

  async checkLimit(ctx: Context) {
    assertInternalCall(ctx);
    const input = checkLimitSchema.parse(ctx.params);
    const subscription = await findSubscription(input.organizationId);
    const now = new Date();
    const periodStart = subscription?.currentPeriodStart ?? startOfUtcMonth(now);
    const periodEnd = subscription?.currentPeriodEnd ?? endOfUtcMonth(now);
    const used = await sumUsage(input.organizationId, {
      metric: input.metric,
      periodStart,
      periodEnd,
    });

    const plan = subscription ? await requirePlan(subscription.planCode) : undefined;
    const configured = plan?.limits[input.metric];
    const limit = typeof configured === "number" && Number.isFinite(configured) ? configured : null;
    const projected = used + input.quantity;
    const allowed = limit === null || projected <= limit;

    return {
      organizationId: input.organizationId,
      subscriptionId: subscription?.id ?? null,
      metric: input.metric,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      used,
      requested: input.quantity,
      projected,
      limit,
      remaining: limit === null ? null : Math.max(0, limit - projected),
      allowed,
      reason: limit === null ? "NO_CONFIGURED_LIMIT" : allowed ? "WITHIN_LIMIT" : "LIMIT_EXCEEDED",
    };
  },
};
