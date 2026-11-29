import { sql as drizzleSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { invalidateWallet } from "@lab/accounts";
import { createSqlClient, schema, type Database } from "@lab/database";
import { submitTransferDrizzle } from "@lab/transfers/drizzle";
import { CURRENCY, type CallInput, type Variant, type VariantResult } from "../common";

function patchUnsafe(reserved: any, onQuery: (ms: number) => void): void {
  const original = reserved.unsafe.bind(reserved);
  const timed = new WeakSet<object>();
  reserved.unsafe = (text: string, values?: unknown[], options?: unknown) => {
    const start = performance.now();
    const query = original(text, values, options);
    if (timed.has(query)) return query;
    timed.add(query);
    const then = query.then.bind(query);
    query.then = (onFulfilled?: (value: unknown) => unknown, onRejected?: (error: unknown) => unknown) =>
      then(
        (value: unknown) => {
          onQuery(performance.now() - start);
          return onFulfilled ? onFulfilled(value) : value;
        },
        (error: unknown) => {
          onQuery(performance.now() - start);
          if (onRejected) return onRejected(error);
          throw error;
        },
      );
    return query;
  };
}

export class DrizzleVariant implements Variant {
  readonly id = "drizzle" as const;
  private readonly sql = createSqlClient();

  constructor(private readonly amountMinor: bigint) {}

  async run(input: CallInput): Promise<VariantResult> {
    const reserveStart = performance.now();
    const reserved = await this.sql.reserve();
    const acquireMs = performance.now() - reserveStart;
    let roundTripMs = 0;
    let transactionMs = 0;

    // Drizzle reads statement parsers from client.options; a reserved
    // postgres.js connection does not expose that property by itself.
    (reserved as any).options = (this.sql as any).options;
    patchUnsafe(reserved, (ms) => {
      roundTripMs += ms;
    });

    const db = drizzle(reserved as never, { schema }) as Database;
    (db as any).transaction = async (fn: (tx: Database) => Promise<unknown>) => {
      const start = performance.now();
      await db.execute(drizzleSql.raw("BEGIN"));
      try {
        const value = await fn(db);
        await db.execute(drizzleSql.raw("COMMIT"));
        return value;
      } catch (error) {
        try {
          await db.execute(drizzleSql.raw("ROLLBACK"));
        } catch {
          // The original failure is more useful than a rollback failure.
        }
        throw error;
      } finally {
        transactionMs += performance.now() - start;
      }
    };

    try {
      const transfer = await submitTransferDrizzle(
        {
          sourceWalletId: input.sourceWalletId,
          destinationWalletId: input.destinationWalletId,
          amountMinor: this.amountMinor.toString(),
          currency: CURRENCY,
          correlationId: input.correlationId,
          idempotencyKey: input.idempotencyKey,
        },
        db,
      );
      if (transfer.state === "posted") {
        await Promise.all([
          invalidateWallet(input.sourceWalletId),
          invalidateWallet(input.destinationWalletId),
        ]);
      }
      const state: VariantResult["state"] =
        transfer.state === "posted" ? "posted" : transfer.state === "failed" ? "failed" : "idempotent";
      return { acquireMs, roundTripMs, transactionMs, state };
    } finally {
      reserved.release();
    }
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }
}
