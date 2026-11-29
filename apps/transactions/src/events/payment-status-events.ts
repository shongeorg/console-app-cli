import { db, outbox, transactions } from "@finflow/database";
import { eq } from "drizzle-orm";
import type { Context, Service } from "moleculer";

type PaymentStatusEvent = {
  paymentId: string;
  organizationId: string;
  correlationId?: string;
  reason?: string;
};

async function markTransaction(
  paymentId: string,
  status: string,
  eventType: string,
): Promise<void> {
  const rows = await db
    .update(transactions)
    .set({ status, updatedAt: new Date() })
    .where(eq(transactions.paymentId, paymentId))
    .returning();
  const transaction = rows[0];
  if (!transaction) return;
  await db
    .insert(outbox)
    .values({
      aggregateType: "transaction",
      aggregateId: transaction.id,
      eventType,
      eventVersion: 1,
      payload: {
        transactionId: transaction.id,
        organizationId: transaction.organizationId,
        status,
        paymentId,
      },
      topic: "finflow.transactions.v1",
      partitionKey: transaction.organizationId,
    })
    .onConflictDoUpdate({
      target: [outbox.aggregateType, outbox.aggregateId, outbox.eventType, outbox.eventVersion],
      set: {
        payload: {
          transactionId: transaction.id,
          organizationId: transaction.organizationId,
          status,
          paymentId,
        },
        publishedAt: null,
        attempts: 0,
        lastError: null,
      },
    });
}

export const paymentStatusEvents = {
  async "payment.cancelled"(this: Service, ctx: Context<PaymentStatusEvent>) {
    await markTransaction(ctx.params.paymentId, "failed", "transaction.updated");
  },

  async "payment.refunded"(this: Service, ctx: Context<PaymentStatusEvent>) {
    const payload = ctx.params;
    const rows = await db
      .select({ id: transactions.id, status: transactions.status })
      .from(transactions)
      .where(eq(transactions.paymentId, payload.paymentId))
      .limit(1);
    const transaction = rows[0];
    if (transaction?.status !== "posted") return;
    await this.broker.call(
      "transactions.reverse",
      {
        transactionId: transaction.id,
        organizationId: payload.organizationId,
        reason: payload.reason ?? "payment refunded",
      },
      { meta: { internal: true } },
    );
  },
};
