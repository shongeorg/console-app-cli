import { randomUUID } from "node:crypto";
import {
  paymentAuthorizeSchema,
  paymentCancelSchema,
  paymentCaptureSchema,
  paymentCreateSchema,
  paymentListQuerySchema,
  paymentRefundSchema,
} from "@finflow/contracts";
import { db, outbox, outboxRequeueValues, payments } from "@finflow/database";
import { AppError, notFound, recordAudit, requireTenant } from "@finflow/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Context } from "moleculer";

type PaymentRow = typeof payments.$inferSelect;
type QuotaCheck = {
  allowed: boolean;
  periodEnd: string;
  limit: number | null;
  projected: number;
  used: number;
  remaining: number | null;
};

function view(payment: PaymentRow, replayed = false) {
  return {
    id: payment.id,
    organizationId: payment.organizationId,
    sourceAccountId: payment.sourceAccountId,
    destinationAccountId: payment.destinationAccountId,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    description: payment.description,
    status: payment.status,
    provider: payment.provider,
    providerReference: payment.providerReference,
    refundedAmountMinor: payment.refundedAmountMinor,
    failureReason: payment.failureReason,
    idempotencyKey: payment.idempotencyKey,
    correlationId: payment.correlationId,
    replayed,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };
}

async function requeue(paymentId: string, eventType: string): Promise<void> {
  await db
    .update(outbox)
    .set(outboxRequeueValues)
    .where(
      and(
        eq(outbox.aggregateType, "payment"),
        eq(outbox.aggregateId, paymentId),
        eq(outbox.eventType, eventType),
      ),
    );
}

async function outboxEvent(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  payment: PaymentRow,
  eventType: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await tx.insert(outbox).values({
    aggregateType: "payment",
    aggregateId: payment.id,
    eventType,
    eventVersion: 1,
    payload: {
      paymentId: payment.id,
      organizationId: payment.organizationId,
      sourceAccountId: payment.sourceAccountId,
      destinationAccountId: payment.destinationAccountId,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      status: payment.status,
      correlationId: payment.correlationId,
      ...extra,
    },
    topic: "finflow.payments.v1",
    partitionKey: payment.organizationId,
  });
}

async function findPayment(id: string): Promise<PaymentRow> {
  const found = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
  const payment = found[0];
  if (!payment) throw notFound("Payment");
  return payment;
}

export const paymentActions = {
  async create(ctx: Context) {
    const input = paymentCreateSchema.parse(ctx.params);
    const params = ctx.params as Record<string, unknown>;
    const tenant = await requireTenant(ctx, params.organizationId, "finance_manager");
    const internalMeta = { internal: true } as const;

    const organizationExists = await ctx.call<boolean, Record<string, string>>(
      "organization.exists",
      { id: tenant.organizationId },
      { meta: internalMeta },
    );
    if (!organizationExists) {
      throw new AppError("VALIDATION_ERROR", "Unknown organization", 400);
    }

    const [sourceValid, destinationValid] = await Promise.all([
      ctx.call<boolean, Record<string, string>>(
        "ledger.accountBelongsToOrganization",
        { accountId: input.sourceAccountId, organizationId: tenant.organizationId },
        { meta: internalMeta },
      ),
      ctx.call<boolean, Record<string, string>>(
        "ledger.accountBelongsToOrganization",
        { accountId: input.destinationAccountId, organizationId: tenant.organizationId },
        { meta: internalMeta },
      ),
    ]);
    if (!sourceValid || !destinationValid) {
      throw new AppError("VALIDATION_ERROR", "Unknown source or destination account", 400);
    }

    const idempotencyKey = input.idempotencyKey ?? randomUUID();
    const requestMeta = ctx.meta as Record<string, unknown>;
    const correlationId =
      typeof requestMeta.correlationId === "string" ? requestMeta.correlationId : randomUUID();
    const provider = typeof params.provider === "string" ? params.provider : "mock";

    const quotaScope = {
      organizationId: tenant.organizationId,
      metric: "payments",
      idempotencyKey,
    };
    const existingPayment = await db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, tenant.organizationId),
          eq(payments.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    let quotaReleaseParams: Record<string, unknown> | undefined;
    const releaseQuota = async (): Promise<void> => {
      if (!quotaReleaseParams) return;
      await ctx
        .call("billing.releaseQuotaReservation", quotaReleaseParams, { meta: internalMeta })
        .catch(() => undefined);
    };

    if (!existingPayment[0]) {
      const quota = await ctx.call<QuotaCheck, Record<string, unknown>>(
        "billing.checkLimit",
        { ...quotaScope, quantity: 1 },
        { meta: internalMeta },
      );
      quotaReleaseParams = { ...quotaScope, periodEnd: quota.periodEnd };
      if (!quota.allowed) {
        await releaseQuota();
        throw new AppError(
          "QUOTA_EXCEEDED",
          `Payment quota exceeded (${quota.projected}/${quota.limit ?? "∞"})`,
          429,
          {
            metric: quotaScope.metric,
            limit: quota.limit,
            used: quota.used,
            projected: quota.projected,
            remaining: quota.remaining,
          },
        );
      }
    }

    let result: { payment: PaymentRow; replayed: boolean };
    try {
      result = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(payments)
          .values({
            organizationId: tenant.organizationId,
            sourceAccountId: input.sourceAccountId,
            destinationAccountId: input.destinationAccountId,
            amountMinor: input.amountMinor,
            currency: input.currency,
            description: input.description ?? null,
            provider,
            idempotencyKey,
            correlationId,
          })
          .onConflictDoNothing({
            target: [payments.organizationId, payments.idempotencyKey],
          })
          .returning();

        const payment = inserted[0];
        if (!payment) {
          const existing = await tx
            .select()
            .from(payments)
            .where(
              and(
                eq(payments.organizationId, tenant.organizationId),
                eq(payments.idempotencyKey, idempotencyKey),
              ),
            )
            .limit(1);
          const existingPayment = existing[0];
          if (!existingPayment) throw new AppError("INTERNAL", "Idempotent insert failed", 500);
          return { payment: existingPayment, replayed: true };
        }

        await outboxEvent(tx, payment, "payment.created", { usageMetric: "payments" });
        return { payment, replayed: false };
      });
    } catch (error) {
      await releaseQuota();
      throw error;
    }

    if (result.replayed) {
      await releaseQuota();
      await requeue(result.payment.id, "payment.created");
    }
    await recordAudit(ctx, {
      action: result.replayed ? "payment.replayed" : "payment.created",
      targetType: "payment",
      targetId: result.payment.id,
      organizationId: tenant.organizationId,
      metadata: {
        amountMinor: result.payment.amountMinor,
        currency: result.payment.currency,
        idempotencyKey,
      },
    });
    return view(result.payment, result.replayed);
  },

  async authorize(ctx: Context) {
    const input = paymentAuthorizeSchema.parse(ctx.params);
    const payment = await findPayment(input.paymentId);
    await requireTenant(ctx, payment.organizationId, "finance_manager");
    if (payment.status !== "pending") {
      throw new AppError("CONFLICT", `Cannot authorize a ${payment.status} payment`, 409);
    }

    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(payments)
        .set({ status: "authorized", authorizedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(payments.id, payment.id), eq(payments.status, "pending")))
        .returning();
      const next = rows[0];
      if (!next) throw new AppError("CONFLICT", "Payment status changed concurrently", 409);
      await outboxEvent(tx, next, "payment.authorized");
      return next;
    });
    await recordAudit(ctx, {
      action: "payment.authorized",
      targetType: "payment",
      targetId: payment.id,
      organizationId: payment.organizationId,
    });
    return view(updated);
  },

  async capture(ctx: Context) {
    const input = paymentCaptureSchema.parse(ctx.params);
    const payment = await findPayment(input.paymentId);
    await requireTenant(ctx, payment.organizationId, "finance_manager");
    if (payment.status !== "authorized") {
      throw new AppError("CONFLICT", `Cannot capture a ${payment.status} payment`, 409);
    }

    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(payments)
        .set({ status: "completed", capturedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(payments.id, payment.id), eq(payments.status, "authorized")))
        .returning();
      const next = rows[0];
      if (!next) throw new AppError("CONFLICT", "Payment status changed concurrently", 409);
      await outboxEvent(tx, next, "payment.completed");
      return next;
    });
    await recordAudit(ctx, {
      action: "payment.captured",
      targetType: "payment",
      targetId: payment.id,
      organizationId: payment.organizationId,
    });
    return view(updated);
  },

  async cancel(ctx: Context) {
    const input = paymentCancelSchema.parse(ctx.params);
    const payment = await findPayment(input.paymentId);
    await requireTenant(ctx, payment.organizationId, "finance_manager");
    if (!["pending", "authorized"].includes(payment.status)) {
      throw new AppError("CONFLICT", `Cannot cancel a ${payment.status} payment`, 409);
    }

    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(payments)
        .set({
          status: "cancelled",
          canceledAt: new Date(),
          failureReason: input.reason ?? "canceled by user",
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id))
        .returning();
      const next = rows[0];
      if (!next) throw new AppError("INTERNAL", "Unable to cancel payment", 500);
      await outboxEvent(tx, next, "payment.cancelled");
      return next;
    });
    await recordAudit(ctx, {
      action: "payment.cancelled",
      targetType: "payment",
      targetId: payment.id,
      organizationId: payment.organizationId,
      metadata: { reason: input.reason },
    });
    return view(updated);
  },

  async refund(ctx: Context) {
    const input = paymentRefundSchema.parse(ctx.params);
    const payment = await findPayment(input.paymentId);
    await requireTenant(ctx, payment.organizationId, "admin");
    if (!["completed", "partially_refunded"].includes(payment.status)) {
      throw new AppError("CONFLICT", `Cannot refund a ${payment.status} payment`, 409);
    }
    const requested = BigInt(input.amountMinor ?? payment.amountMinor);
    const alreadyRefunded = BigInt(payment.refundedAmountMinor);
    const total = BigInt(payment.amountMinor);
    if (requested <= 0n || alreadyRefunded + requested > total) {
      throw new AppError("VALIDATION_ERROR", "Refund amount exceeds remaining amount", 400);
    }

    const nextRefunded = alreadyRefunded + requested;
    const status = nextRefunded === total ? "refunded" : "partially_refunded";
    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(payments)
        .set({
          status,
          refundedAmountMinor: nextRefunded.toString(),
          failureReason: input.reason ?? null,
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id))
        .returning();
      const next = rows[0];
      if (!next) throw new AppError("INTERNAL", "Unable to refund payment", 500);
      await outboxEvent(tx, next, "payment.refunded", {
        refundAmountMinor: requested.toString(),
      });
      return next;
    });
    await recordAudit(ctx, {
      action: "payment.refunded",
      targetType: "payment",
      targetId: payment.id,
      organizationId: payment.organizationId,
      metadata: { amountMinor: requested.toString(), reason: input.reason },
    });
    return view(updated);
  },

  async list(ctx: Context) {
    const query = paymentListQuerySchema.parse(ctx.params);
    const params = ctx.params as Record<string, unknown>;
    const tenant = await requireTenant(ctx, params.organizationId);
    const where = query.status
      ? and(eq(payments.organizationId, tenant.organizationId), eq(payments.status, query.status))
      : eq(payments.organizationId, tenant.organizationId);

    const rows = await db
      .select()
      .from(payments)
      .where(where)
      .orderBy(desc(payments.createdAt))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map((payment) => view(payment)), ...query };
  },

  async get(ctx: Context<{ id: string }>) {
    const payment = await findPayment(ctx.params.id);
    await requireTenant(ctx, payment.organizationId);
    return view(payment);
  },

  async getStatus(ctx: Context<{ id: string }>) {
    const payment = await findPayment(ctx.params.id);
    await requireTenant(ctx, payment.organizationId);
    return { id: payment.id, status: payment.status, updatedAt: payment.updatedAt.toISOString() };
  },

  async totals(ctx: Context<{ organizationId: string }>) {
    const tenant = await requireTenant(ctx, ctx.params.organizationId);
    const [row] = await db
      .select({
        count: sql<number>`count(*)::int`,
        completed: sql<string>`coalesce(sum(${payments.amountMinor}) filter (where ${payments.status} = 'completed'), '0')`,
      })
      .from(payments)
      .where(eq(payments.organizationId, tenant.organizationId));
    return {
      count: row?.count ?? 0,
      completedAmountMinor: row?.completed ?? "0",
    };
  },
};
