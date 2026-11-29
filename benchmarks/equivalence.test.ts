import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { closeRedis } from "@lab/accounts";
import {
  CURRENCY,
  OPENING_BALANCE_MINOR,
  databaseUrl,
  ensureDataset,
  idempotencyPattern,
  numberText,
  resetDataset,
  walletPattern,
  type CallInput,
  type Variant,
  type VariantId,
} from "./common";
import { BunSqlOptimizedVariant } from "./variants/bunsql-optimized";
import { BunSqlVariant } from "./variants/bunsql";
import { DrizzleVariant } from "./variants/drizzle";

const amount = 100n;
const runId = `eq${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
const admin = new Bun.SQL(databaseUrl(), { max: 10 });
let wallets: string[] = [];

function createVariant(id: VariantId): Variant {
  if (id === "drizzle") return new DrizzleVariant(amount);
  if (id === "bunsql") return new BunSqlVariant(amount);
  return new BunSqlOptimizedVariant(amount);
}

function input(opIndex: number, key: string, source: string, destination: string): CallInput {
  return {
    opIndex,
    sourceWalletId: source,
    destinationWalletId: destination,
    idempotencyKey: `bench:${runId}:${key}`,
    transferId: `btr_eq_${crypto.randomUUID()}`,
    correlationId: `eq_${runId}_${opIndex}`,
  };
}

async function normalize(): Promise<void> {
  await resetDataset(admin, runId);
  await admin.unsafe(`update accounts.accounts set status = 'active' where id = $1`, [
    `bench_acc_${runId}`,
  ]);
  await admin.unsafe(`update accounts.wallets set currency = 'USD' where id like $1`, [
    walletPattern(runId),
  ]);
}

async function snapshot(): Promise<Record<string, number | string>> {
  const pattern = idempotencyPattern(runId);
  const [transfer] = await admin.unsafe(
    `
      select
        count(*) filter (where state = 'posted')::int as posted,
        count(*) filter (where state = 'failed')::int as failed
      from transfers.transfers where idempotency_key like $1
    `,
    [pattern],
  );
  const [ledger] = await admin.unsafe(
    `
      select count(*)::int as entries from ledger.entries
      where transfer_id in (select id from transfers.transfers where idempotency_key like $1)
    `,
    [pattern],
  );
  const [posting] = await admin.unsafe(
    `
      select count(*)::int as postings from ledger.postings
      where transfer_id in (select id from transfers.transfers where idempotency_key like $1)
    `,
    [pattern],
  );
  const [outbox] = await admin.unsafe(
    `
      select
        count(*) filter (where event_type = 'transfer.posted.v1')::int as posted_events,
        count(*) filter (where event_type = 'transfer.failed.v1')::int as failed_events
      from transfers.outbox
      where aggregate_id in (select id from transfers.transfers where idempotency_key like $1)
    `,
    [pattern],
  );
  const [balance] = await admin.unsafe(
    `select coalesce(sum(balance_minor), 0)::text as total from accounts.wallets where id like $1`,
    [walletPattern(runId)],
  );
  return {
    posted: Number(transfer.posted ?? 0),
    failed: Number(transfer.failed ?? 0),
    entries: Number(ledger.entries ?? 0),
    postings: Number(posting.postings ?? 0),
    postedEvents: Number(outbox.posted_events ?? 0),
    failedEvents: Number(outbox.failed_events ?? 0),
    walletTotal: String(balance.total ?? "0"),
  };
}

const expectedOpeningTotal = numberText(OPENING_BALANCE_MINOR * BigInt(10));
const variants: VariantId[] = ["drizzle", "bunsql", "bunsql-optimized"];

beforeAll(async () => {
  wallets = await ensureDataset(admin, 10, runId);
});

afterAll(async () => {
  await resetDataset(admin, runId);
  await closeRedis().catch(() => undefined);
  await admin.close();
});

for (const variantId of variants) {
  describe(`equivalence: ${variantId}`, () => {
    let variant: Variant;

    beforeAll(() => {
      variant = createVariant(variantId);
    });

    afterAll(async () => {
      await variant.close();
    });

    test("posts exactly once with double-entry, outbox and unchanged total", async () => {
      await normalize();
      const source = wallets[0] as string;
      const destination = wallets[1] as string;
      const outcome = await variant.run(input(0, `eq:${variantId}:post`, source, destination));
      expect(outcome.state).toBe("posted");
      expect(await snapshot()).toEqual({
        posted: 1,
        failed: 0,
        entries: 2,
        postings: 1,
        postedEvents: 1,
        failedEvents: 0,
        walletTotal: expectedOpeningTotal,
      });

      const [event] = await admin.unsafe(
        `
          select payload from transfers.outbox
          where aggregate_id in (select id from transfers.transfers where idempotency_key like $1)
            and event_type = 'transfer.posted.v1'
        `,
        [`bench:${runId}:eq:${variantId}:post`],
      );
      const rawPayload = event?.payload;
      const payload = (
        typeof rawPayload === "string" ? JSON.parse(rawPayload) : rawPayload
      ) as Record<string, unknown>;
      expect(payload.eventType).toBe("transfer.posted.v1");
      expect(payload.sourceWalletId).toBe(source);
      expect(payload.destinationWalletId).toBe(destination);
      expect(payload.amountMinor).toBe(amount.toString());
      expect(payload.currency).toBe(CURRENCY);
    });

    test("repeated idempotency key does not create a second transfer", async () => {
      await normalize();
      const source = wallets[0] as string;
      const destination = wallets[1] as string;
      const key = `eq:${variantId}:idem`;
      expect((await variant.run(input(0, key, source, destination))).state).toBe("posted");
      // Drizzle returns the persisted TransferView of the existing row, so its
      // reported state is "posted"; Bun.sql variants report "idempotent".
      // The business guarantee under test is that no second transfer is created.
      expect((await variant.run(input(1, key, source, destination))).state).toBe(
        variantId === "drizzle" ? "posted" : "idempotent",
      );
      const state = await snapshot();
      expect(state.posted).toBe(1);
      expect(state.entries).toBe(2);
      expect(state.postings).toBe(1);
      expect(state.postedEvents).toBe(1);
    });

    test("self-transfer fails without ledger, balance or posted outbox changes", async () => {
      await normalize();
      const wallet = wallets[0] as string;
      const outcome = await variant.run(input(0, `eq:${variantId}:self`, wallet, wallet));
      expect(outcome.state).toBe("failed");
      expect(await snapshot()).toEqual({
        posted: 0,
        failed: 1,
        entries: 0,
        postings: 0,
        postedEvents: 0,
        failedEvents: 1,
        walletTotal: expectedOpeningTotal,
      });
    });

    test("insufficient funds fails and rolls back the pending transfer", async () => {
      await normalize();
      const source = wallets[0] as string;
      const destination = wallets[1] as string;
      await admin.unsafe(`update accounts.wallets set balance_minor = 1 where id = $1`, [source]);
      const outcome = await variant.run(input(0, `eq:${variantId}:funds`, source, destination));
      expect(outcome.state).toBe("failed");
      const state = await snapshot();
      expect(state.posted).toBe(0);
      expect(state.failed).toBe(1);
      expect(state.entries).toBe(0);
      expect(state.postings).toBe(0);
      expect(state.postedEvents).toBe(0);
      expect(state.failedEvents).toBe(1);
      await normalize();
    });

    test("currency mismatch fails with the same side effects", async () => {
      await normalize();
      const source = wallets[0] as string;
      const destination = wallets[1] as string;
      await admin.unsafe(`update accounts.wallets set currency = 'EUR' where id = $1`, [destination]);
      const outcome = await variant.run(input(0, `eq:${variantId}:currency`, source, destination));
      expect(outcome.state).toBe("failed");
      const state = await snapshot();
      expect(state.posted).toBe(0);
      expect(state.failed).toBe(1);
      expect(state.entries).toBe(0);
      expect(state.postings).toBe(0);
      expect(state.postedEvents).toBe(0);
      expect(state.failedEvents).toBe(1);
      await normalize();
    });

    test("closed source account fails with the same side effects", async () => {
      await normalize();
      const source = wallets[0] as string;
      const destination = wallets[1] as string;
      await admin.unsafe(`update accounts.accounts set status = 'closed' where id = $1`, [
        `bench_acc_${runId}`,
      ]);
      const outcome = await variant.run(input(0, `eq:${variantId}:account`, source, destination));
      expect(outcome.state).toBe("failed");
      const state = await snapshot();
      expect(state.posted).toBe(0);
      expect(state.failed).toBe(1);
      expect(state.entries).toBe(0);
      expect(state.postings).toBe(0);
      expect(state.postedEvents).toBe(0);
      expect(state.failedEvents).toBe(1);
      await normalize();
    });

    test("missing wallet throws and leaves no partial rows", async () => {
      await normalize();
      const source = wallets[0] as string;
      await expect(
        variant.run(input(0, `eq:${variantId}:missing`, source, "wallet_does_not_exist")),
      ).rejects.toThrow();
      const state = await snapshot();
      expect(state.posted).toBe(0);
      expect(state.failed).toBe(0);
      expect(state.entries).toBe(0);
      expect(state.postings).toBe(0);
      expect(state.postedEvents).toBe(0);
      expect(state.failedEvents).toBe(0);
      expect(state.walletTotal).toBe(expectedOpeningTotal);
    });
  });
}
