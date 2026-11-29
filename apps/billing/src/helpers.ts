import {
  db,
  type invoices,
  outbox,
  subscriptionPlans,
  subscriptions,
  usageRecords,
} from "@finflow/database";
import { AppError, notFound, requireTenant, type TenantRole } from "@finflow/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Context } from "moleculer";

type PlanRow = typeof subscriptionPlans.$inferSelect;
type SubscriptionRow = typeof subscriptions.$inferSelect;
type InvoiceRow = typeof invoices.$inferSelect;
type UsageRow = typeof usageRecords.$inferSelect;
type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const DAY_MS = 24 * 60 * 60 * 1000;

export function isInternal(ctx: Context): boolean {
  return (ctx.meta as Record<string, unknown>).internal === true;
}

/** Client calls must be authorized for the tenant; trusted service calls carry meta.internal. */
export async function scopedOrganization(
  ctx: Context,
  organizationId: unknown,
  role: TenantRole = "viewer",
): Promise<string> {
  if (typeof organizationId !== "string" || organizationId.length === 0) {
    throw new AppError("VALIDATION_ERROR", "organizationId is required", 400);
  }
  if (isInternal(ctx)) return organizationId;
  return (await requireTenant(ctx, organizationId, role)).organizationId;
}

export async function findPlan(code: string): Promise<PlanRow | undefined> {
  const rows = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, code))
    .limit(1);
  return rows[0];
}

export async function requirePlan(code: string, requireActive = false): Promise<PlanRow> {
  const plan = await findPlan(code);
  if (!plan) {
    throw new AppError("NOT_FOUND", `Subscription plan "${code}" is not configured`, 404, {
      code,
    });
  }
  if (requireActive && plan.status !== "active") {
    throw new AppError("CONFLICT", `Subscription plan "${code}" is not active`, 409, { code });
  }
  return plan;
}

export async function findSubscription(
  organizationId: string,
): Promise<SubscriptionRow | undefined> {
  const rows = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, organizationId))
    .limit(1);
  return rows[0];
}

export async function requireSubscription(organizationId: string): Promise<SubscriptionRow> {
  const subscription = await findSubscription(organizationId);
  if (!subscription) throw notFound("Subscription");
  return subscription;
}

export function addInterval(start: Date, interval: string): Date {
  const result = new Date(start.getTime());
  if (interval === "day") return new Date(result.getTime() + DAY_MS);
  if (interval === "week") return new Date(result.getTime() + 7 * DAY_MS);

  let months: number;
  if (interval === "month") months = 1;
  else if (interval === "year") months = 12;
  else throw new AppError("INTERNAL", `Unsupported plan interval "${interval}"`, 500);

  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export function viewPlan(plan: PlanRow) {
  return {
    code: plan.code,
    name: plan.name,
    description: plan.description,
    priceMinor: plan.priceMinor,
    currency: plan.currency,
    interval: plan.interval,
    trialDays: plan.trialDays,
    limits: plan.limits,
    status: plan.status,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
  };
}

export function viewSubscription(subscription: SubscriptionRow) {
  return {
    id: subscription.id,
    organizationId: subscription.organizationId,
    planCode: subscription.planCode,
    status: subscription.status,
    trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
    currentPeriodStart: subscription.currentPeriodStart.toISOString(),
    currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd === "true",
    canceledAt: subscription.canceledAt?.toISOString() ?? null,
    createdAt: subscription.createdAt.toISOString(),
    updatedAt: subscription.updatedAt.toISOString(),
  };
}

export function viewUsage(record: UsageRow, replayed = false) {
  return {
    id: record.id,
    organizationId: record.organizationId,
    metric: record.metric,
    quantity: record.quantity,
    periodStart: record.periodStart.toISOString(),
    periodEnd: record.periodEnd.toISOString(),
    idempotencyKey: record.idempotencyKey,
    replayed,
    createdAt: record.createdAt.toISOString(),
  };
}

export function viewInvoice(invoice: InvoiceRow) {
  return {
    id: invoice.id,
    organizationId: invoice.organizationId,
    subscriptionId: invoice.subscriptionId,
    number: invoice.number,
    amountMinor: invoice.amountMinor,
    currency: invoice.currency,
    status: invoice.status,
    periodStart: invoice.periodStart.toISOString(),
    periodEnd: invoice.periodEnd.toISOString(),
    createdAt: invoice.createdAt.toISOString(),
  };
}

export type SubscriptionChange =
  | "subscribed"
  | "plan_changed"
  | "cancel_scheduled"
  | "renewed"
  | "canceled";

/** Keeps the subscription.changed outbox event idempotent across repeated changes. */
export async function insertSubscriptionChanged(
  tx: DbTransaction,
  subscription: SubscriptionRow,
  change: SubscriptionChange,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  const payload = {
    subscriptionId: subscription.id,
    organizationId: subscription.organizationId,
    planCode: subscription.planCode,
    status: subscription.status,
    change,
    ...metadata,
    changedAt: new Date().toISOString(),
  };
  await tx
    .insert(outbox)
    .values({
      aggregateType: "subscription",
      aggregateId: subscription.id,
      eventType: "subscription.changed",
      eventVersion: 1,
      payload,
      topic: "finflow.billing.v1",
      partitionKey: subscription.organizationId,
    })
    .onConflictDoUpdate({
      target: [outbox.aggregateType, outbox.aggregateId, outbox.eventType, outbox.eventVersion],
      set: { payload, publishedAt: null, attempts: 0, lastError: null },
    });
}

export async function emitSubscriptionChanged(
  ctx: Context,
  subscription: SubscriptionRow,
  change: SubscriptionChange,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await ctx.emit("subscription.changed", {
    subscriptionId: subscription.id,
    organizationId: subscription.organizationId,
    planCode: subscription.planCode,
    status: subscription.status,
    change,
    ...metadata,
  });
}

export function currentPeriodBounds(start: Date, end: Date | undefined, now: Date) {
  const periodStart = start;
  const periodEnd = end ?? now;
  if (periodEnd.getTime() <= periodStart.getTime()) {
    throw new AppError("VALIDATION_ERROR", "periodEnd must be after periodStart", 400);
  }
  return { periodStart, periodEnd };
}

export function startOfUtcMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

export function endOfUtcMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

export async function sumUsage(
  organizationId: string,
  options: { metric?: string; periodStart?: Date; periodEnd?: Date } = {},
): Promise<number> {
  const conditions = [eq(usageRecords.organizationId, organizationId)];
  if (options.metric !== undefined) {
    conditions.push(eq(usageRecords.metric, options.metric));
  }
  if (options.periodStart !== undefined) {
    conditions.push(gte(usageRecords.periodStart, options.periodStart));
  }
  if (options.periodEnd !== undefined) {
    conditions.push(lt(usageRecords.periodStart, options.periodEnd));
  }

  const rows = await db
    .select({ total: sql<string>`coalesce(sum(${usageRecords.quantity}), 0)` })
    .from(usageRecords)
    .where(and(...conditions));
  return Number(rows[0]?.total ?? "0");
}
