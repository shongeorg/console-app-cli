import { db, outbox, transactions } from "@finflow/database";
import { eq } from "drizzle-orm";
import type { Context, Service } from "moleculer";

export type PaymentCreatedEvent = {
  paymentId: string;
  organizationId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amountMinor: string;
  currency: string;
  correlationId: string;
};

export const paymentEvents = {
  async "payment.created"(this: Service, ctx: Context<PaymentCreatedEvent>) {
    const payload = ctx.params;
    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(transactions)
        .values({
          paymentId: payload.paymentId,
          organizationId: payload.organizationId,
          amountMinor: payload.amountMinor,
          currency: payload.currency,
          status: "posted",
          correlationId: payload.correlationId,
        })
        .onConflictDoNothing({ target: transactions.paymentId })
        .returning({ id: transactions.id });

      const transaction =
        inserted[0] ??
        (
          await tx
            .select({ id: transactions.id })
            .from(transactions)
            .where(eq(transactions.paymentId, payload.paymentId))
            .limit(1)
        )[0];

      if (!transaction) throw new Error("Unable to create or locate transaction");

      const eventPayload = {
        transactionId: transaction.id,
        paymentId: payload.paymentId,
        organizationId: payload.organizationId,
        sourceAccountId: payload.sourceAccountId,
        destinationAccountId: payload.destinationAccountId,
        amountMinor: payload.amountMinor,
        currency: payload.currency,
        correlationId: payload.correlationId,
      };

      await tx
        .insert(outbox)
        .values({
          aggregateType: "transaction",
          aggregateId: transaction.id,
          eventType: "transaction.created",
          eventVersion: 1,
          payload: eventPayload,
          topic: "finflow.transactions.v1",
          partitionKey: payload.organizationId,
        })
        .onConflictDoUpdate({
          target: [outbox.aggregateType, outbox.aggregateId, outbox.eventType, outbox.eventVersion],
          set: { payload: eventPayload, publishedAt: null, attempts: 0, lastError: null },
        });
    });
  },
};
