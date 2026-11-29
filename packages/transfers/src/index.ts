import { adjustBalance, invalidateWallet, lockWallet } from "@lab/accounts";
import type { TransferFailedEvent, TransferPostedEvent } from "@lab/contracts";
import {
  accounts,
  type Database,
  db as defaultDb,
  type Transaction,
  transfers,
} from "@lab/database";
import { postDoubleEntry } from "@lab/ledger";
import { metrics } from "@lab/observability";
import { insertOutboxEvent } from "@lab/outbox";
import {
  formatMinor,
  correlationId as makeCorrelationId,
  NotFoundError,
  newId,
  parseMinor,
  positiveMinor,
} from "@lab/shared";
import { and, desc, eq } from "drizzle-orm";
import { closeTransferSql, submitTransfer } from "./sql-runtime";
import type { SubmitTransferInput, TransferView } from "./types";

export type { SubmitTransferInput, TransferView } from "./types";
export { closeTransferSql, submitTransfer };

type Row = typeof transfers.$inferSelect;

function view(row: Row): TransferView {
  return {
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    sourceWalletId: row.sourceWalletId,
    destinationWalletId: row.destinationWalletId,
    amountMinor: formatMinor(row.amountMinor),
    currency: row.currency,
    state: row.state,
    correlationId: row.correlationId,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
  };
}

async function timed<T>(stage: string, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await work();
  } finally {
    metrics.transferStageDuration.observe({ stage }, (performance.now() - start) / 1000);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    String((error as { code: unknown }).code) === "23505"
  );
}

async function findByIdempotencyKey(key: string, database: Database): Promise<TransferView | null> {
  const [row] = await database
    .select()
    .from(transfers)
    .where(eq(transfers.idempotencyKey, key))
    .limit(1);
  return row ? view(row) : null;
}

async function failTransfer(
  tx: Transaction,
  row: Row,
  input: SubmitTransferInput,
  reason: string,
  correlation: string,
): Promise<TransferView> {
  const [updated] = await tx
    .update(transfers)
    .set({
      state: "failed",
      failureReason: reason.slice(0, 200),
      updatedAt: new Date(),
    })
    .where(eq(transfers.id, row.id))
    .returning();
  if (!updated) throw new Error("failed to mark transfer as failed");

  const event: TransferFailedEvent = {
    eventId: newId("evt"),
    eventType: "transfer.failed.v1",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: correlation,
    transferId: row.id,
    sourceWalletId: input.sourceWalletId,
    destinationWalletId: input.destinationWalletId,
    amountMinor: formatMinor(parseMinor(input.amountMinor)),
    currency: input.currency,
    reason: reason.slice(0, 200),
  };
  await insertOutboxEvent(tx, "transfers", event);
  return view(updated);
}

async function lockWalletsInOrder(
  tx: Transaction,
  firstId: string,
  secondId: string,
): Promise<{
  first: Awaited<ReturnType<typeof lockWallet>>;
  second: Awaited<ReturnType<typeof lockWallet>>;
}> {
  const ordered = [firstId, secondId].sort();
  const first = await lockWallet(tx, ordered[0] as string);
  const second = await lockWallet(tx, ordered[1] as string);
  return { first, second };
}

export async function submitTransferDrizzle(
  input: SubmitTransferInput,
  database: Database = defaultDb,
): Promise<TransferView> {
  const submitStart = performance.now();
  try {
    const existing = await timed("idempotency_lookup", () =>
      findByIdempotencyKey(input.idempotencyKey, database),
    );
    if (existing) return existing;

    const amount = positiveMinor(input.amountMinor);
    const correlation = makeCorrelationId(input.correlationId);
    const transferId = newId("trx");

    const result = await timed("transaction_total", () =>
      database.transaction(async (tx) => {
        const [inserted] = await timed("insert_transfer", () =>
          tx
            .insert(transfers)
            .values({
              id: transferId,
              idempotencyKey: input.idempotencyKey,
              sourceWalletId: input.sourceWalletId,
              destinationWalletId: input.destinationWalletId,
              amountMinor: amount,
              currency: input.currency,
              state: "pending",
              correlationId: correlation,
            })
            .onConflictDoNothing()
            .returning(),
        );

        if (!inserted) {
          const [raced] = await timed("idempotency_race_lookup", () =>
            tx
              .select()
              .from(transfers)
              .where(eq(transfers.idempotencyKey, input.idempotencyKey))
              .limit(1),
          );
          if (!raced) throw new Error("idempotent transfer insert disappeared");
          return { transfer: view(raced), changedBalances: false };
        }

        if (input.sourceWalletId === input.destinationWalletId) {
          return {
            transfer: await failTransfer(
              tx,
              inserted,
              input,
              "source and destination wallets must differ",
              correlation,
            ),
            changedBalances: false,
          };
        }

        const { first, second } = await timed("lock_wallets", () =>
          lockWalletsInOrder(tx, input.sourceWalletId, input.destinationWalletId),
        );
        const source = input.sourceWalletId === first.id ? first : second;
        const destination = input.destinationWalletId === first.id ? first : second;

        if (source.currency !== input.currency || destination.currency !== input.currency) {
          return {
            transfer: await failTransfer(tx, inserted, input, "currency mismatch", correlation),
            changedBalances: false,
          };
        }

        const [sourceAccount] = await timed("account_lookup", () =>
          tx.select().from(accounts).where(eq(accounts.id, source.accountId)).limit(1),
        );
        if (sourceAccount?.status !== "active") {
          return {
            transfer: await failTransfer(
              tx,
              inserted,
              input,
              "source account is not active",
              correlation,
            ),
            changedBalances: false,
          };
        }

        if (source.balanceMinor < amount) {
          return {
            transfer: await failTransfer(tx, inserted, input, "insufficient funds", correlation),
            changedBalances: false,
          };
        }

        await timed("ledger_posting", () =>
          postDoubleEntry(tx, {
            transferId,
            sourceWalletId: source.id,
            destinationWalletId: destination.id,
            amountMinor: amount,
            currency: input.currency,
          }),
        );
        await timed("balance_updates", async () => {
          await adjustBalance(tx, source.id, -amount);
          await adjustBalance(tx, destination.id, amount);
        });

        const posted = await timed("finalize_transfer", async () => {
          const rows = await tx
            .update(transfers)
            .set({ state: "posted", postedAt: new Date(), updatedAt: new Date() })
            .where(eq(transfers.id, transferId))
            .returning();
          const row = rows[0];
          if (!row) throw new Error("failed to mark transfer as posted");

          const event: TransferPostedEvent = {
            eventId: newId("evt"),
            eventType: "transfer.posted.v1",
            version: 1,
            occurredAt: new Date().toISOString(),
            correlationId: correlation,
            transferId,
            sourceWalletId: source.id,
            destinationWalletId: destination.id,
            amountMinor: formatMinor(amount),
            currency: input.currency,
          };
          await insertOutboxEvent(tx, "transfers", event);
          return row;
        });

        return { transfer: view(posted), changedBalances: true };
      }),
    );

    if (result.changedBalances) {
      await timed("cache_invalidation", () =>
        Promise.all([
          invalidateWallet(input.sourceWalletId),
          invalidateWallet(input.destinationWalletId),
        ]),
      );
    }
    return result.transfer;
  } catch (error) {
    if (isUniqueViolation(error)) {
      const raced = await timed("idempotency_race_lookup", () =>
        findByIdempotencyKey(input.idempotencyKey, database),
      );
      if (raced) return raced;
    }
    throw error;
  } finally {
    metrics.transferStageDuration.observe(
      { stage: "submit_total" },
      (performance.now() - submitStart) / 1000,
    );
  }
}

export async function getTransfer(
  id: string,
  database: Database = defaultDb,
): Promise<TransferView> {
  const [row] = await database.select().from(transfers).where(eq(transfers.id, id)).limit(1);
  if (!row) throw new NotFoundError("Transfer");
  return view(row);
}

export async function listTransfers(
  limit = 20,
  database: Database = defaultDb,
): Promise<TransferView[]> {
  const rows = await database
    .select()
    .from(transfers)
    .orderBy(desc(transfers.createdAt))
    .limit(Math.min(limit, 100));
  return rows.map(view);
}

export async function transfersForWallet(
  walletId: string,
  limit = 20,
  database: Database = defaultDb,
): Promise<TransferView[]> {
  const rows = await database
    .select()
    .from(transfers)
    .where(and(eq(transfers.sourceWalletId, walletId), eq(transfers.state, "posted")))
    .orderBy(desc(transfers.createdAt))
    .limit(Math.min(limit, 100));
  return rows.map(view);
}

export function isPostingComplete(transfer: TransferView): boolean {
  return transfer.state === "posted" && transfer.postedAt !== null;
}
