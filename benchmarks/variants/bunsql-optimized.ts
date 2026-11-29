import {
  begin,
  commit,
  eventPayload,
  failTransfer,
  invalidate,
  queryFactory,
  result,
  rollback,
  type TimingState,
} from "./bunsql-common";
import {
  CURRENCY,
  databaseUrl,
  poolMax,
  type CallInput,
  type Variant,
  type VariantResult,
} from "../common";

export class BunSqlOptimizedVariant implements Variant {
  readonly id = "bunsql-optimized" as const;
  private readonly sql = new Bun.SQL(databaseUrl(), { max: poolMax() });

  constructor(private readonly amountMinor: bigint) {}

  async run(input: CallInput): Promise<VariantResult> {
    if (this.amountMinor <= 0n) throw new Error("amount must be positive");
    const reserveStart = performance.now();
    const reserved = await this.sql.reserve();
    const acquireMs = performance.now() - reserveStart;
    const timing: TimingState = { roundTripMs: 0, transactionMs: 0 };
    const query = queryFactory(reserved, timing);

    try {
      const txStart = performance.now();
      await begin(query);
      try {
        const inserted = await query(
          `insert into transfers.transfers
             (id, idempotency_key, source_wallet_id, destination_wallet_id, amount_minor, currency, state, correlation_id)
           values ($1, $2, $3, $4, $5::bigint, $6, 'pending', $7)
           on conflict (idempotency_key) do nothing
           returning id, state`,
          [
            input.transferId,
            input.idempotencyKey,
            input.sourceWalletId,
            input.destinationWalletId,
            this.amountMinor.toString(),
            CURRENCY,
            input.correlationId,
          ],
        );
        if (!inserted[0]) {
          await commit(query);
          timing.transactionMs += performance.now() - txStart;
          return result(acquireMs, timing, "idempotent");
        }

        if (input.sourceWalletId === input.destinationWalletId) {
          await failTransfer(query, input, this.amountMinor, "source and destination wallets must differ", true);
          await commit(query);
          timing.transactionMs += performance.now() - txStart;
          return result(acquireMs, timing, "failed");
        }

        const walletRows = await query(
          `select w.id, w.account_id, w.currency, w.balance_minor, a.status as account_status
           from accounts.wallets w
           join accounts.accounts a on a.id = w.account_id
           where w.id in ($1, $2)
           order by w.id
           for update of w`,
          [input.sourceWalletId, input.destinationWalletId],
        );
        if (walletRows.length !== 2) throw new Error("wallet not found");
        const first = walletRows[0] as Record<string, string>;
        const second = walletRows[1] as Record<string, string>;
        const source = first.id === input.sourceWalletId ? first : second;
        const destination = first.id === input.destinationWalletId ? first : second;
        if (!source || !destination) throw new Error("wallet not found");

        let reason: string | undefined;
        if (source.currency !== CURRENCY || destination.currency !== CURRENCY) {
          reason = "currency mismatch";
        } else if (source.account_status !== "active") {
          reason = "source account is not active";
        } else if (BigInt(source.balance_minor ?? "0") < this.amountMinor) {
          reason = "insufficient funds";
        }
        if (reason) {
          await failTransfer(query, input, this.amountMinor, reason, true);
          await commit(query);
          timing.transactionMs += performance.now() - txStart;
          return result(acquireMs, timing, "failed");
        }

        const debitEntryId = crypto.randomUUID();
        const creditEntryId = crypto.randomUUID();
        await query(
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
            input.transferId,
            this.amountMinor.toString(),
            CURRENCY,
            debitEntryId,
            creditEntryId,
            debitEntryId,
            source.id,
            creditEntryId,
            destination.id,
          ],
        );

        await query(
          `update accounts.wallets
           set balance_minor = balance_minor + case id
                 when $1 then $3::bigint
                 when $2 then $4::bigint
                 else 0::bigint
               end,
               version = version + 1,
               updated_at = now()
           where id in ($1, $2)`,
          [source.id, destination.id, (-this.amountMinor).toString(), this.amountMinor.toString()],
        );

        await query(
          `with u as (
             update transfers.transfers set state = 'posted', posted_at = now(), updated_at = now()
             where id = $1 returning id, state
           ), o as (
             insert into transfers.outbox (id, aggregate_id, event_type, topic, payload, created_at)
             select $2, u.id, 'transfer.posted.v1', $3, $4::jsonb, now() from u
             returning id
           )
           select state from u`,
          [
            input.transferId,
            crypto.randomUUID(),
            "lab.transfers.v1",
            eventPayload(input, this.amountMinor, "transfer.posted.v1"),
          ],
        );
        await commit(query);
        timing.transactionMs += performance.now() - txStart;
        await invalidate(input);
        return result(acquireMs, timing, "posted");
      } catch (error) {
        await rollback(query).catch(() => undefined);
        timing.transactionMs += performance.now() - txStart;
        throw error;
      }
    } finally {
      reserved.release();
    }
  }

  async close(): Promise<void> {
    await this.sql.close();
  }
}
