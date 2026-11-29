import { invalidateWallet } from "@lab/accounts";
import { EVENT_TOPICS } from "@lab/contracts";
import { getApiSql, queryFactory, type SqlRow } from "@lab/database/bun-client";
import { metrics } from "@lab/observability";
import {
  formatMinor,
  correlationId as makeCorrelationId,
  newId,
  nowIso,
  positiveMinor,
} from "@lab/shared";
import type { SubmitTransferInput, TransferView } from "./types";

type Row = SqlRow;
type Query = (text: string, values?: unknown[]) => Promise<Row[]>;

function observeStage(stage: string, startedAt: number): void {
  metrics.transferStageDuration.observe({ stage }, (performance.now() - startedAt) / 1000);
}

async function timed<T>(stage: string, work: () => Promise<T>): Promise<T> {
  const startedAt = performance.now();
  try {
    return await work();
  } finally {
    observeStage(stage, startedAt);
  }
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function view(row: Row): TransferView {
  return {
    id: String(row.id),
    idempotencyKey: String(row.idempotency_key),
    sourceWalletId: String(row.source_wallet_id),
    destinationWalletId: String(row.destination_wallet_id),
    amountMinor: formatMinor(BigInt(row.amount_minor as string)),
    currency: String(row.currency),
    state: row.state as TransferView["state"],
    correlationId: String(row.correlation_id),
    failureReason: row.failure_reason == null ? null : String(row.failure_reason),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    postedAt: row.posted_at == null ? null : iso(row.posted_at),
  };
}

function eventPayload(
  input: SubmitTransferInput,
  transferId: string,
  amountMinor: string,
  eventType: "transfer.posted.v1" | "transfer.failed.v1",
  correlation: string,
  reason?: string,
): string {
  const event: Record<string, unknown> = {
    eventId: newId("evt"),
    version: 1,
    occurredAt: nowIso(),
    correlationId: correlation,
    eventType,
    transferId,
    sourceWalletId: input.sourceWalletId,
    destinationWalletId: input.destinationWalletId,
    amountMinor,
    currency: input.currency,
  };
  if (reason) event.reason = reason.slice(0, 200);
  return JSON.stringify(event);
}

async function findByIdempotencyKey(query: Query, key: string): Promise<TransferView | null> {
  const [row] = await timed("idempotent_lookup", () =>
    query(`select * from transfers.transfers where idempotency_key = $1 limit 1`, [key]),
  );
  return row ? view(row) : null;
}

async function failTransfer(
  query: Query,
  input: SubmitTransferInput,
  row: Row,
  reason: string,
  amountMinor: string,
  correlation: string,
): Promise<TransferView> {
  const [updated] = await timed("fail_mark", () =>
    query(
      `with u as (
         update transfers.transfers
         set state = 'failed', failure_reason = $2::text, updated_at = now()
         where id = $1
         returning *
       ), o as (
         insert into transfers.outbox (id, aggregate_id, event_type, topic, payload, created_at)
         select $3, u.id, 'transfer.failed.v1', $4, $5::jsonb, now() from u
       )
       select * from u`,
      [
        String(row.id),
        reason.slice(0, 200),
        newId("out"),
        EVENT_TOPICS["transfer.failed.v1"],
        eventPayload(input, String(row.id), amountMinor, "transfer.failed.v1", correlation, reason),
      ],
    ),
  );
  if (!updated) throw new Error("failed to mark transfer as failed");
  return view(updated);
}

/**
 * Runtime transfer write path. Uses parameterised Bun.sql with a single locked
 * wallet query and consolidated ledger/outbox statements. Schema, migrations and
 * read models remain on the Drizzle toolchain.
 */
export async function submitTransfer(input: SubmitTransferInput): Promise<TransferView> {
  const started = performance.now();
  try {
    const amount = positiveMinor(input.amountMinor);
    const amountMinor = formatMinor(amount);
    const correlation = makeCorrelationId(input.correlationId);
    const transferId = newId("trx");

    const acquireStarted = performance.now();
    const reserved = await (async () => {
      metrics.dbConnectionWaiters.inc();
      try {
        return await getApiSql().reserve();
      } catch (error) {
        metrics.dbConnectionErrors.inc();
        throw error;
      } finally {
        metrics.dbConnectionWaiters.dec();
      }
    })();
    const reservedAt = performance.now();
    const acquireSeconds = (reservedAt - acquireStarted) / 1000;
    metrics.dbConnectionWait.observe(acquireSeconds);
    metrics.transferStageDuration.observe({ stage: "pool_acquire" }, acquireSeconds);
    metrics.dbConnectionsReserved.inc();
    const query = queryFactory(reserved as never);
    try {
      await timed("tx_begin", () => query("begin"));
      try {
        const [inserted] = await timed("insert_transfer", () =>
          query(
            `insert into transfers.transfers
               (id, idempotency_key, source_wallet_id, destination_wallet_id, amount_minor, currency, state, correlation_id)
             values ($1, $2, $3, $4, $5::bigint, $6, 'pending', $7)
             on conflict (idempotency_key) do nothing
             returning *`,
            [
              transferId,
              input.idempotencyKey,
              input.sourceWalletId,
              input.destinationWalletId,
              amountMinor,
              input.currency,
              correlation,
            ],
          ),
        );

        if (!inserted) {
          const existing = await findByIdempotencyKey(query, input.idempotencyKey);
          await query("commit");
          if (!existing) throw new Error("idempotent transfer insert disappeared");
          return existing;
        }

        if (input.sourceWalletId === input.destinationWalletId) {
          const failed = await failTransfer(
            query,
            input,
            inserted,
            "source and destination wallets must differ",
            amountMinor,
            correlation,
          );
          await query("commit");
          return failed;
        }

        const walletRows = await timed("wallet_lock", () =>
          query(
            `select w.id, w.account_id, w.currency, w.balance_minor, a.status as account_status
             from accounts.wallets w
             join accounts.accounts a on a.id = w.account_id
             where w.id in ($1, $2)
             order by w.id
             for update of w`,
            [input.sourceWalletId, input.destinationWalletId],
          ),
        );
        if (walletRows.length !== 2) throw new Error("wallet not found");
        const first = walletRows[0] as Row;
        const second = walletRows[1] as Row;
        const source = first.id === input.sourceWalletId ? first : second;
        const destination = first.id === input.destinationWalletId ? first : second;
        if (!source || !destination) throw new Error("wallet not found");

        if (source.currency !== input.currency || destination.currency !== input.currency) {
          const failed = await failTransfer(
            query,
            input,
            inserted,
            "currency mismatch",
            amountMinor,
            correlation,
          );
          await query("commit");
          return failed;
        }
        if (source.account_status !== "active") {
          const failed = await failTransfer(
            query,
            input,
            inserted,
            "source account is not active",
            amountMinor,
            correlation,
          );
          await query("commit");
          return failed;
        }
        if (BigInt(String(source.balance_minor ?? "0")) < amount) {
          const failed = await failTransfer(
            query,
            input,
            inserted,
            "insufficient funds",
            amountMinor,
            correlation,
          );
          await query("commit");
          return failed;
        }

        const debitEntryId = newId("ent");
        const creditEntryId = newId("ent");
        await timed("ledger_insert", () =>
          query(
            `with p as (
               insert into ledger.postings (transfer_id, amount_minor, currency, debit_entry_id, credit_entry_id, created_at)
               values ($1, $2::bigint, $3, $4, $5, now())
               returning transfer_id
             ), d as (
               insert into ledger.entries (id, transfer_id, wallet_id, side, amount_minor, currency, created_at)
               values ($6, $1, $7, 'debit', $2::bigint, $3, now())
             ), c as (
               insert into ledger.entries (id, transfer_id, wallet_id, side, amount_minor, currency, created_at)
               values ($8, $1, $9, 'credit', $2::bigint, $3, now())
             )
             select transfer_id from p`,
            [
              String(inserted.id),
              amountMinor,
              input.currency,
              debitEntryId,
              creditEntryId,
              debitEntryId,
              String(source.id),
              creditEntryId,
              String(destination.id),
            ],
          ),
        );

        await timed("balance_update", () =>
          query(
            `update accounts.wallets
             set balance_minor = balance_minor + case id
                   when $1 then $3::bigint
                   when $2 then $4::bigint
                   else 0::bigint
                 end,
                 version = version + 1,
                 updated_at = now()
             where id in ($1, $2)`,
            [String(source.id), String(destination.id), `-${amountMinor}`, amountMinor],
          ),
        );

        const [posted] = await timed("post_outbox", () =>
          query(
            `with u as (
               update transfers.transfers
               set state = 'posted', posted_at = now(), updated_at = now()
               where id = $1
               returning *
             ), o as (
               insert into transfers.outbox (id, aggregate_id, event_type, topic, payload, created_at)
               select $2, u.id, 'transfer.posted.v1', $3, $4::jsonb, now() from u
             )
             select * from u`,
            [
              String(inserted.id),
              newId("out"),
              EVENT_TOPICS["transfer.posted.v1"],
              eventPayload(
                input,
                String(inserted.id),
                amountMinor,
                "transfer.posted.v1",
                correlation,
              ),
            ],
          ),
        );
        if (!posted) throw new Error("failed to mark transfer as posted");

        await timed("tx_commit", () => query("commit"));
        const redisStarted = performance.now();
        await Promise.all([
          invalidateWallet(input.sourceWalletId),
          invalidateWallet(input.destinationWalletId),
        ]);
        observeStage("redis_invalidate", redisStarted);
        return view(posted);
      } catch (error) {
        await timed("tx_rollback", () => query("rollback").catch(() => undefined));
        throw error;
      }
    } finally {
      metrics.dbConnectionsReserved.dec();
      metrics.dbConnectionHold.observe((performance.now() - reservedAt) / 1000);
      reserved.release();
    }
  } finally {
    metrics.transferStageDuration.observe(
      { stage: "submit_total" },
      (performance.now() - started) / 1000,
    );
  }
}
