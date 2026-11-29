import { randomUUID } from "node:crypto";
import { paymentCreateSchema, paymentListQuerySchema } from "@finflow/contracts";
import { db, ledgerAccounts, organizations, outbox, payments } from "@finflow/database";
import { AppError, notFound } from "@finflow/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Context } from "moleculer";

function view(payment: typeof payments.$inferSelect, replayed = false) {
  return {
    id: payment.id,
    organizationId: payment.organizationId,
    sourceAccountId: payment.sourceAccountId,
    destinationAccountId: payment.destinationAccountId,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    description: payment.description,
    status: payment.status,
    idempotencyKey: payment.idempotencyKey,
    correlationId: payment.correlationId,
    failureReason: payment.failureReason,
    replayed,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };
}

export const paymentActions = {
  async create(ctx: Context) {
    const params = ctx.params as Record<string, unknown>;
    const input = paymentCreateSchema.parse(params);
    const organizationId = params.organizationId;
    if (typeof organizationId !== "string") {
      throw new AppError("VALIDATION_ERROR", "organizationId is required", 400);
    }

    const idempotencyKey = input.idempotencyKey ?? randomUUID();
    const requestMeta = ctx.meta as Record<string, unknown>;
    const correlationId =
      typeof requestMeta.correlationId === "string" ? requestMeta.correlationId : randomUUID();

    const organization = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (organization.length === 0)
      throw new AppError("VALIDATION_ERROR", "Unknown organization", 400);

    const accounts = await db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.organizationId, organizationId));
    const accountIds = new Set(accounts.map((account) => account.id));
    if (!accountIds.has(input.sourceAccountId) || !accountIds.has(input.destinationAccountId)) {
      throw new AppError("VALIDATION_ERROR", "Unknown source or destination account", 400);
    }

    const result = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(payments)
        .values({
          organizationId,
          sourceAccountId: input.sourceAccountId,
          destinationAccountId: input.destinationAccountId,
          amountMinor: input.amountMinor,
          currency: input.currency,
          description: input.description,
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
              eq(payments.organizationId, organizationId),
              eq(payments.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1);
        const existingPayment = existing[0];
        if (!existingPayment) throw new AppError("INTERNAL", "Idempotent insert failed", 500);
        return { payment: existingPayment, replayed: true, created: false };
      }

      await tx.insert(outbox).values({
        aggregateType: "payment",
        aggregateId: payment.id,
        eventType: "payment.created",
        eventVersion: 1,
        payload: {
          paymentId: payment.id,
          organizationId,
          sourceAccountId: payment.sourceAccountId,
          destinationAccountId: payment.destinationAccountId,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          correlationId,
        },
        topic: "finflow.payments.v1",
        partitionKey: organizationId,
      });

      return { payment, replayed: false, created: true };
    });

    if (result.created) {
      await ctx.broker.emit("payment.created", {
        paymentId: result.payment.id,
        organizationId,
        sourceAccountId: result.payment.sourceAccountId,
        destinationAccountId: result.payment.destinationAccountId,
        amountMinor: result.payment.amountMinor,
        currency: result.payment.currency,
        correlationId,
      });
    }

    return view(result.payment, result.replayed);
  },

  async list(ctx: Context) {
    const query = paymentListQuerySchema.parse(ctx.params);
    const params = ctx.params as Record<string, unknown>;
    const where = query.status
      ? and(
          eq(payments.organizationId, String(params.organizationId)),
          eq(payments.status, query.status),
        )
      : eq(payments.organizationId, String(params.organizationId));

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
    const found = await db.select().from(payments).where(eq(payments.id, ctx.params.id)).limit(1);
    const payment = found[0];
    if (!payment) throw notFound("Payment");
    return view(payment);
  },
};
