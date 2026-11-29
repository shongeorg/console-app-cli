import { transactionListQuerySchema, transactionReversalSchema } from "@finflow/contracts";
import { db, outbox, transactions } from "@finflow/database";
import { AppError, notFound, recordAudit, requireTenant } from "@finflow/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Context } from "moleculer";

function view(transaction: typeof transactions.$inferSelect) {
  return {
    id: transaction.id,
    paymentId: transaction.paymentId,
    organizationId: transaction.organizationId,
    amountMinor: transaction.amountMinor,
    currency: transaction.currency,
    status: transaction.status,
    correlationId: transaction.correlationId,
    reversalOf: transaction.reversalOf,
    createdAt: transaction.createdAt.toISOString(),
    updatedAt: transaction.updatedAt.toISOString(),
  };
}

async function findTransaction(id: string) {
  const found = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const transaction = found[0];
  if (!transaction) throw notFound("Transaction");
  return transaction;
}

export const transactionActions = {
  async list(ctx: Context) {
    const query = transactionListQuerySchema.parse(ctx.params);
    const params = ctx.params as Record<string, unknown>;
    const tenant = await requireTenant(ctx, params.organizationId);
    const conditions = [eq(transactions.organizationId, tenant.organizationId)];
    if (query.status) conditions.push(eq(transactions.status, query.status));

    const rows = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.createdAt))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(view), ...query };
  },

  async get(ctx: Context<{ id: string }>) {
    const transaction = await findTransaction(ctx.params.id);
    await requireTenant(ctx, transaction.organizationId);
    return view(transaction);
  },

  async reverse(ctx: Context) {
    const input = transactionReversalSchema.parse(ctx.params);
    const original = await findTransaction(input.transactionId);
    const internal = (ctx.meta as Record<string, unknown>).internal === true;
    const organizationId = internal
      ? String((ctx.params as Record<string, unknown>).organizationId ?? original.organizationId)
      : original.organizationId;
    if (internal && organizationId !== original.organizationId) {
      throw new AppError("FORBIDDEN", "Tenant mismatch", 403);
    }
    const tenant = internal
      ? { organizationId }
      : await requireTenant(ctx, original.organizationId, "admin");
    if (original.status !== "posted") {
      throw new AppError("CONFLICT", `Cannot reverse a ${original.status} transaction`, 409);
    }
    if (original.reversalOf) {
      throw new AppError("CONFLICT", "A reversal transaction cannot be reversed", 409);
    }

    const existing = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.reversalOf, original.id),
          eq(transactions.organizationId, tenant.organizationId),
        ),
      )
      .limit(1);
    if (existing.length > 0) return view(existing[0] as typeof transactions.$inferSelect);

    const reversal = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(transactions)
        .values({
          organizationId: tenant.organizationId,
          // A reversal is not a new payment; payment_id is unique per original payment.
          paymentId: null,
          amountMinor: original.amountMinor,
          currency: original.currency,
          status: "reversing",
          correlationId: original.correlationId,
          reversalOf: original.id,
        })
        .returning();
      const created = inserted[0];
      if (!created) throw new AppError("INTERNAL", "Unable to create reversal", 500);
      await tx.insert(outbox).values({
        aggregateType: "transaction",
        aggregateId: created.id,
        eventType: "transaction.reversed",
        eventVersion: 1,
        payload: {
          transactionId: created.id,
          originalTransactionId: original.id,
          organizationId: tenant.organizationId,
          amountMinor: original.amountMinor,
          currency: original.currency,
          reason: input.reason,
          correlationId: original.correlationId,
        },
        topic: "finflow.transactions.v1",
        partitionKey: tenant.organizationId,
      });
      return created;
    });

    await recordAudit(ctx, {
      action: "transaction.reversed",
      targetType: "transaction",
      targetId: original.id,
      organizationId: tenant.organizationId,
      metadata: { reversalTransactionId: reversal.id, reason: input.reason },
    });
    return view(reversal);
  },

  async getByPayment(ctx: Context<{ paymentId: string }>) {
    const found = await db
      .select()
      .from(transactions)
      .where(eq(transactions.paymentId, ctx.params.paymentId))
      .limit(1);
    const transaction = found[0];
    if (!transaction) throw notFound("Transaction");
    await requireTenant(ctx, transaction.organizationId);
    return view(transaction);
  },
};
