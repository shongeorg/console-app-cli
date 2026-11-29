import { db, subscriptions, usageRecords } from "@finflow/database";
import { assertInternalCall, notFound } from "@finflow/shared";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Context } from "moleculer";
import {
  currentPeriodBounds,
  endOfUtcMonth,
  findSubscription,
  requirePlan,
  scopedOrganization,
  startOfUtcMonth,
  sumUsage,
} from "../helpers.js";
import {
  quotaDecision,
  reconcileUsageCounter,
  releaseUsageReservation,
  reserveUsage,
} from "../redis.js";
import {
  checkLimitSchema,
  getUsageSchema,
  quotaReservationSchema,
  recordUsageSchema,
} from "../schemas.js";
import { recordUsageEvent } from "../usage-recording.js";

type QuotaCheck = {
  organizationId: string;
  subscriptionId: string | null;
  metric: string;
  periodStart: string;
  periodEnd: string;
  used: number;
  reserved: number;
  requested: number;
  projected: number;
  limit: number | null;
  remaining: number | null;
  allowed: boolean;
  enforcement: "postgres" | "redis";
  reason: string;
};

async function checkLimit(input: {
  organizationId: string;
  metric: string;
  quantity: number;
  idempotencyKey?: string | undefined;
}): Promise<QuotaCheck> {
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

  let decision = quotaDecision({
    used,
    reserved: 0,
    quantity: input.quantity,
    limit,
  });
  let enforcement: "postgres" | "redis" = "postgres";

  if (limit !== null && input.idempotencyKey) {
    try {
      decision = await reserveUsage(
        {
          organizationId: input.organizationId,
          metric: input.metric,
          periodEnd,
        },
        {
          idempotencyKey: input.idempotencyKey,
          quantity: input.quantity,
          durableUsed: used,
          limit,
        },
      );
      enforcement = "redis";
    } catch {
      // Redis is a burst guard, not the source of truth. PostgreSQL totals
      // remain sufficient for correctness when the cache is unavailable.
    }
  }

  return {
    organizationId: input.organizationId,
    subscriptionId: subscription?.id ?? null,
    metric: input.metric,
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd.toISOString(),
    used,
    reserved: decision.reserved,
    requested: input.quantity,
    projected: decision.projected,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - decision.projected),
    allowed: decision.allowed,
    enforcement,
    reason:
      limit === null ? "NO_CONFIGURED_LIMIT" : decision.allowed ? "WITHIN_LIMIT" : "LIMIT_EXCEEDED",
  };
}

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

    return recordUsageEvent({
      organizationId,
      metric: input.metric,
      quantity: input.quantity,
      periodStart,
      periodEnd,
      idempotencyKey: input.idempotencyKey,
    });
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
    return checkLimit(input);
  },

  async releaseQuotaReservation(ctx: Context) {
    assertInternalCall(ctx);
    const input = quotaReservationSchema.parse(ctx.params);
    try {
      await releaseUsageReservation(
        {
          organizationId: input.organizationId,
          metric: input.metric,
          periodEnd: input.periodEnd ? new Date(input.periodEnd) : endOfUtcMonth(new Date()),
        },
        input.idempotencyKey,
      );
    } catch {
      // Expiry at period end bounds stale reservations even if this fails.
    }
    return { released: true };
  },

  /** Rebuilds Redis baselines from durable PostgreSQL totals. */
  async reconcileUsage(ctx: Context) {
    assertInternalCall(ctx);
    const active = await db
      .select()
      .from(subscriptions)
      .where(inArray(subscriptions.status, ["active", "trialing"]));
    let counters = 0;

    for (const subscription of active) {
      const plan = await requirePlan(subscription.planCode);
      for (const [metric, limit] of Object.entries(plan.limits)) {
        if (typeof limit !== "number" || !Number.isFinite(limit)) continue;
        const used = await sumUsage(subscription.organizationId, {
          metric,
          periodStart: subscription.currentPeriodStart,
          periodEnd: subscription.currentPeriodEnd,
        });
        try {
          await reconcileUsageCounter(
            {
              organizationId: subscription.organizationId,
              metric,
              periodEnd: subscription.currentPeriodEnd,
            },
            used,
          );
          counters += 1;
        } catch {
          // A cache miss is safe: checkLimit refreshes the baseline from SQL.
        }
      }
    }

    return { subscriptions: active.length, counters };
  },
};
