import {
  begin,
  commit,
  eventPayload,
  failTransfer,
  insertOutboxEvent,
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

export class BunSqlVariant implements Variant {
  readonly id = "bunsql" as const;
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
      const existing = await query(
        `select id, state from transfers.transfers where idempotency_key = $1 limit 1`,
        [input.idempotencyKey],
      );
      if (existing[0]) {
        return result(acquireMs, timing, "idempotent");
      }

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
          await failTransfer(query, input, this.amountMinor, "source and destination wallets must differ", false);
          await commit(query);
          timing.transactionMs += performance.now() - txStart;
          return result(acquireMs, timing, "failed");
        }

        const walletRows = await query(
          `select id, account_id, currency, balance_minor
           from accounts.wallets where id in ($1, $2) order by id for update`,
          [input.sourceWalletId, input.destinationWalletId],
        );
        if (walletRows.length !== 2) throw new Error("wallet not found");
        const first = walletRows[0] as Record<string, string>;
        const second = walletRows[1] as Record<string, string>;
        const source = first.id === input.sourceWalletId ? first : second;
        const destination = first.id === input.destinationWalletId ? first : second;
        if (!source || !destination) throw new Error("wallet not found");

        if (source.currency !== CURRENCY || destination.currency !== CURRENCY) {
          await failTransfer(query, input, this.amountMinor, "currency mismatch", false);
          await commit(query);
          timing.transactionMs += performance.now() - txStart;
          return result(acquireMs, timing, "failed");
        }

        const accountRows = await query(
          `select status from accounts.accounts where id = $1 limit 1`,
          [source.account_id],
        );
        if (accountRows[0]?.status !== "active") {
          await failTransfer(query, input, this.amountMinor, "source account is not active", false);
          await commit(query);
          timing.transactionMs += performance.now() - txStart;
          return result(acquireMs, timing, "failed");
        }

        if (BigInt(source.balance_minor ?? "0") < this.amountMinor) {
          await failTransfer(query, input, this.amountMinor, "insufficient funds", false);
          await commit(query);
          timing.transactionMs += performance.now() - txStart;
          return result(acquireMs, timing, "failed");
        }

        const debitEntryId = crypto.randomUUID();
        const creditEntryId = crypto.randomUUID();
        await query(
          `insert into ledger.entries (id, transfer_id, wallet_id, side, amount_minor, currency, created_at)
           values ($1, $2, $3, 'debit', $4::bigint, $5, now())`,
          [debitEntryId, input.transferId, source.id, this.amountMinor.toString(), CURRENCY],
        );
        await query(
          `insert into ledger.entries (id, transfer_id, wallet_id, side, amount_minor, currency, created_at)
           values ($1, $2, $3, 'credit', $4::bigint, $5, now())`,
          [creditEntryId, input.transferId, destination.id, this.amountMinor.toString(), CURRENCY],
        );
        await query(
          `insert into ledger.postings (transfer_id, amount_minor, currency, debit_entry_id, credit_entry_id, created_at)
           values ($1, $2::bigint, $3, $4, $5, now())`,
          [
            input.transferId,
            this.amountMinor.toString(),
            CURRENCY,
            debitEntryId,
            creditEntryId,
          ],
        );

        await query(
          `update accounts.wallets set balance_minor = balance_minor + $2::bigint, version = version + 1, updated_at = now()
           where id = $1`,
          [source.id, (-this.amountMinor).toString()],
        );
        await query(
          `update accounts.wallets set balance_minor = balance_minor + $2::bigint, version = version + 1, updated_at = now()
           where id = $1`,
          [destination.id, this.amountMinor.toString()],
        );
        await query(
          `update transfers.transfers set state = 'posted', posted_at = now(), updated_at = now()
           where id = $1 returning id, state`,
          [input.transferId],
        );
        await insertOutboxEvent(
          query,
          input.transferId,
          "transfer.posted.v1",
          eventPayload(input, this.amountMinor, "transfer.posted.v1"),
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
