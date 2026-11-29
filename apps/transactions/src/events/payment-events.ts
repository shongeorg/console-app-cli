import { db, transactions } from "@finflow/database";
import type { Service } from "moleculer";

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
  async "payment.created"(this: Service, payload: PaymentCreatedEvent) {
    const inserted = await db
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

    const id = inserted[0]?.id;
    if (id) {
      this.broker.emit("transaction.created", {
        transactionId: id,
        paymentId: payload.paymentId,
        organizationId: payload.organizationId,
        amountMinor: payload.amountMinor,
        currency: payload.currency,
        correlationId: payload.correlationId,
      });
    }
  },
};
