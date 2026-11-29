import { db, ledgerAccounts, ledgerEntries, outbox } from "@finflow/database";
import { eq } from "drizzle-orm";
import type { Service } from "moleculer";

export type TransactionCreatedEvent = {
  transactionId: string;
  paymentId: string;
  organizationId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amountMinor: string;
  currency: string;
  correlationId: string;
};

export const transactionEvents = {
  async "transaction.created"(this: Service, payload: TransactionCreatedEvent) {
    const accounts = await db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.organizationId, payload.organizationId));

    const ids = new Set(accounts.map((account) => account.id));
    if (!ids.has(payload.sourceAccountId) || !ids.has(payload.destinationAccountId)) {
      this.logger.warn({ payload }, "Cannot post ledger: unknown account");
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .insert(ledgerEntries)
        .values([
          {
            transactionId: payload.transactionId,
            accountId: payload.sourceAccountId,
            side: "debit",
            amountMinor: payload.amountMinor,
            currency: payload.currency,
          },
          {
            transactionId: payload.transactionId,
            accountId: payload.destinationAccountId,
            side: "credit",
            amountMinor: payload.amountMinor,
            currency: payload.currency,
          },
        ])
        .onConflictDoNothing({
          target: [ledgerEntries.transactionId, ledgerEntries.side],
        });

      await tx.insert(outbox).values({
        aggregateType: "transaction",
        aggregateId: payload.transactionId,
        eventType: "ledger.entry.created",
        eventVersion: 1,
        payload: {
          transactionId: payload.transactionId,
          paymentId: payload.paymentId,
          amountMinor: payload.amountMinor,
          currency: payload.currency,
        },
        topic: "finflow.ledger.v1",
        partitionKey: payload.transactionId,
      });
    });

    await this.broker.emit("ledger.posted", {
      transactionId: payload.transactionId,
      paymentId: payload.paymentId,
    });
  },
};
