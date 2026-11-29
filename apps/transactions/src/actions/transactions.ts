import { transactionListQuerySchema } from "@finflow/contracts";
import { db, transactions } from "@finflow/database";
import { notFound } from "@finflow/shared";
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

export const transactionActions = {
  async list(ctx: Context) {
    const query = transactionListQuerySchema.parse(ctx.params);
    const params = ctx.params as Record<string, unknown>;
    const conditions = [eq(transactions.organizationId, String(params.organizationId))];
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
    const found = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, ctx.params.id))
      .limit(1);
    const transaction = found[0];
    if (!transaction) throw notFound("Transaction");
    return view(transaction);
  },
};
