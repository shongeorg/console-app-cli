import {
  db,
  ledgerAccounts,
  ledgerEntries,
  ledgerReversals,
  outbox,
  outboxRequeueValues,
} from "@finflow/database";
import { AppError } from "@finflow/shared";
import { eq, sql } from "drizzle-orm";
import type { Context, Service } from "moleculer";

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

export type TransactionReversedEvent = {
  transactionId: string;
  originalTransactionId: string;
  organizationId: string;
  amountMinor: string;
  currency: string;
  reason: string;
  correlationId: string;
};

async function assertBalanced(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  transactionId: string,
): Promise<void> {
  const totals = await tx
    .select({
      side: ledgerEntries.side,
      total: sql<string>`sum(${ledgerEntries.amountMinor})`,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.transactionId, transactionId))
    .groupBy(ledgerEntries.side);

  const debit = BigInt(totals.find((row) => row.side === "debit")?.total ?? "0");
  const credit = BigInt(totals.find((row) => row.side === "credit")?.total ?? "0");
  if (debit !== credit || debit <= 0n) {
    throw new AppError("INTERNAL", "Ledger entries are not balanced", 500);
  }
}

async function upsertLedgerEvent(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  aggregateId: string,
  eventType: string,
  payload: Record<string, unknown>,
  partitionKey: string,
): Promise<void> {
  await tx
    .insert(outbox)
    .values({
      aggregateType: "transaction",
      aggregateId,
      eventType,
      eventVersion: 1,
      payload,
      topic: "finflow.ledger.v1",
      partitionKey,
    })
    .onConflictDoUpdate({
      target: [outbox.aggregateType, outbox.aggregateId, outbox.eventType, outbox.eventVersion],
      set: { payload, ...outboxRequeueValues },
    });
}

export const transactionEvents = {
  async "transaction.created"(this: Service, ctx: Context<TransactionCreatedEvent>) {
    const payload = ctx.params;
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

      await assertBalanced(tx, payload.transactionId);

      const eventPayload = {
        transactionId: payload.transactionId,
        paymentId: payload.paymentId,
        organizationId: payload.organizationId,
        amountMinor: payload.amountMinor,
        currency: payload.currency,
      };
      await upsertLedgerEvent(
        tx,
        payload.transactionId,
        "ledger.entry.created",
        eventPayload,
        payload.transactionId,
      );
      await upsertLedgerEvent(
        tx,
        payload.transactionId,
        "ledger.posted",
        eventPayload,
        payload.organizationId,
      );
    });
  },

  async "transaction.reversed"(this: Service, ctx: Context<TransactionReversedEvent>) {
    const payload = ctx.params;
    // transaction.created and transaction.reversed travel through Kafka independently.
    // Wait briefly for the original posting so a fast reversal is not silently lost.
    let original: Array<{ accountId: string; side: string }> = [];
    for (let attempt = 0; attempt < 15; attempt += 1) {
      original = await db
        .select({ accountId: ledgerEntries.accountId, side: ledgerEntries.side })
        .from(ledgerEntries)
        .where(eq(ledgerEntries.transactionId, payload.originalTransactionId));
      if (original.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (original.length === 0) {
      this.logger.warn({ payload }, "Cannot reverse ledger: original entries missing");
      return;
    }

    await db.transaction(async (tx) => {
      const reversalRows = original.map((entry) => ({
        transactionId: payload.transactionId,
        accountId: entry.accountId,
        side: entry.side === "debit" ? "credit" : "debit",
        amountMinor: payload.amountMinor,
        currency: payload.currency,
      }));
      await tx
        .insert(ledgerEntries)
        .values(reversalRows)
        .onConflictDoNothing({
          target: [ledgerEntries.transactionId, ledgerEntries.side],
        });

      await tx
        .insert(ledgerReversals)
        .values({
          originalTransactionId: payload.originalTransactionId,
          reversalTransactionId: payload.transactionId,
          reason: payload.reason,
        })
        .onConflictDoNothing({ target: ledgerReversals.originalTransactionId });

      await assertBalanced(tx, payload.transactionId);

      const eventPayload = {
        transactionId: payload.transactionId,
        originalTransactionId: payload.originalTransactionId,
        organizationId: payload.organizationId,
        amountMinor: payload.amountMinor,
        currency: payload.currency,
        reason: payload.reason,
      };
      await upsertLedgerEvent(
        tx,
        payload.transactionId,
        "ledger.entry.created",
        eventPayload,
        payload.transactionId,
      );
      await upsertLedgerEvent(
        tx,
        payload.transactionId,
        "ledger.reversed",
        eventPayload,
        payload.organizationId,
      );
    });
  },
};
