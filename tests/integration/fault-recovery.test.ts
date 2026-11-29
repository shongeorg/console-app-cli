import { afterAll, describe, expect, test } from "bun:test";
import { closeRedis, createAccount, getWalletCached } from "@lab/accounts";
import { env } from "@lab/config";
import { EVENT_TOPICS, type AccountCreatedEvent } from "@lab/contracts";
import { accountOutbox, closeDatabase, db } from "@lab/database";
import type { Producer } from "@lab/messaging";
import { claimBatch, markFailed, markPublished, retryTimestamp } from "@lab/outbox";
import { eq } from "drizzle-orm";
import type { KafkaMessage } from "kafkajs";
import type { RedisClientType } from "redis";
import { handleMessage } from "../../apps/analytics-worker/src/index";
import { handleRow } from "../../apps/outbox-relay/src/index";

const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const future = () => new Date(Date.now() + 3_600_000);

type Send = { topic: string; messages: Array<{ headers?: Record<string, string> }> };

function fakeProducer(sends: Send[], failPublish = false): Producer {
  return {
    send: async (args: Send) => {
      if (failPublish && args.topic !== env.LAB_KAFKA_TOPIC_DLQ) {
        throw new Error("broker down");
      }
      sends.push(args);
      return [];
    },
  } as unknown as Producer;
}

function accountEvent(name: string): AccountCreatedEvent {
  return {
    eventId: `evt_fault_${name}_${suffix}`,
    eventType: "account.created.v1",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: `corr_fault_${name}_${suffix}`,
    accountId: `acct_fault_${name}_${suffix}`,
    walletId: `wal_fault_${name}_${suffix}`,
    currency: "USD",
  };
}

async function pendingRow(name: string, payload: unknown) {
  const event = accountEvent(name);
  const [row] = await db
    .insert(accountOutbox)
    .values({
      id: `outbox_fault_${name}_${suffix}`,
      aggregateId: event.accountId,
      eventType: event.eventType,
      topic: EVENT_TOPICS[event.eventType],
      payload: payload as Record<string, unknown>,
      nextAttemptAt: future(),
    })
    .returning();
  if (!row) throw new Error("failed to insert fault-injection outbox row");
  return row;
}

async function readRow(id: string) {
  const [row] = await db.select().from(accountOutbox).where(eq(accountOutbox.id, id)).limit(1);
  return row;
}

function kafkaMessage(value: unknown): KafkaMessage {
  return {
    key: Buffer.from(`fault-${suffix}`),
    value: Buffer.from(JSON.stringify(value)),
    headers: {},
    size: 0,
    attributes: 0,
    offset: "0",
    partition: 0,
    timestamp: Date.now().toString(),
  } as KafkaMessage;
}

afterAll(async () => {
  await closeRedis();
  await closeDatabase();
});

describe("outbox failure handling", () => {
  test("failed publish is retried with backoff before the row is dead", async () => {
    const row = await pendingRow("retry", accountEvent("retry"));
    const sends: Send[] = [];
    const producer = fakeProducer(sends, true);

    await handleRow(producer, "accounts", row);
    let updated = await readRow(row.id);
    expect(updated?.status).toBe("pending");
    expect(updated?.attempts).toBe(1);
    expect(updated?.lastError).toContain("broker down");
    expect(sends).toHaveLength(0);
    expect(retryTimestamp(2).getTime()).toBeGreaterThan(retryTimestamp(1).getTime());

    await db
      .update(accountOutbox)
      .set({ attempts: env.LAB_MAX_ATTEMPTS - 1 })
      .where(eq(accountOutbox.id, row.id));
    updated = await readRow(row.id);
    if (!updated) throw new Error("outbox row disappeared");
    await handleRow(producer, "accounts", updated);

    updated = await readRow(row.id);
    expect(updated?.status).toBe("dead");
    expect(updated?.attempts).toBe(env.LAB_MAX_ATTEMPTS);
    expect(sends).toHaveLength(1);
    expect(sends[0]?.topic).toBe(env.LAB_KAFKA_TOPIC_DLQ);
  })

  test("invalid event contract goes straight to dead and DLQ", async () => {
    const row = await pendingRow("invalid", { eventType: "unknown.v1" });
    const sends: Send[] = [];

    await handleRow(fakeProducer(sends), "accounts", row);

    const updated = await readRow(row.id);
    expect(updated?.status).toBe("dead");
    expect(updated?.lastError).toContain("invalid event contract");
    expect(sends).toHaveLength(1);
    expect(sends[0]?.topic).toBe(env.LAB_KAFKA_TOPIC_DLQ);
  })

  test("pending events survive relay downtime and are claimed once due", async () => {
    const row = await pendingRow("relay", accountEvent("relay"));

    await db.transaction(async (tx) => {
      const before = await claimBatch("accounts", 1000, tx);
      expect(before.some((item) => item.id === row.id)).toBe(false);
    });

    // Set the row due and claim it in one transaction. The epoch timestamp puts
    // it first in the ordered batch, and FOR UPDATE blocks the live relay from
    // taking the same row between the two statements.
    await db.transaction(async (tx) => {
      await tx
        .update(accountOutbox)
        .set({ nextAttemptAt: new Date(0) })
        .where(eq(accountOutbox.id, row.id));
      const due = await claimBatch("accounts", 1000, tx);
      expect(due.some((item) => item.id === row.id)).toBe(true);
      await markPublished(tx, "accounts", row.id);
    });

    await db.transaction(async (tx) => {
      const after = await claimBatch("accounts", 1000, tx);
      expect(after.some((item) => item.id === row.id)).toBe(false);
    });
  });

  test("markFailed keeps dead rows out of the pending queue", async () => {
    const row = await pendingRow("dead", accountEvent("dead"));
    await db.transaction(async (tx) => {
      await markFailed(tx, "accounts", row, "forced dead", 1, future(), true);
    });

    const updated = await readRow(row.id);
    expect(updated?.status).toBe("dead");
    expect(updated?.lastError).toBe("forced dead");
  });
});

describe("consumer failure handling", () => {
  test("main-topic failures go to retry and retry-topic failures go to DLQ", async () => {
    const sends: Send[] = [];
    const producer = fakeProducer(sends);
    const malformed = { eventType: "unknown.v1" };

    await handleMessage(producer, env.LAB_KAFKA_TOPIC_TRANSFERS, kafkaMessage(malformed));
    expect(sends[0]?.topic).toBe(env.LAB_KAFKA_TOPIC_RETRY);
    expect(sends[0]?.messages[0]?.headers?.retryAttempt).toBe("1");
    expect(sends[0]?.messages[0]?.headers?.sourceTopic).toBe(env.LAB_KAFKA_TOPIC_TRANSFERS);

    await handleMessage(producer, env.LAB_KAFKA_TOPIC_RETRY, kafkaMessage(malformed));
    expect(sends[1]?.topic).toBe(env.LAB_KAFKA_TOPIC_DLQ);
    expect(sends[1]?.messages[0]?.headers?.deadReason).toContain("invalid event contract");
  });
});

describe("Redis outage", () => {
  test("wallet reads fall through to authoritative Postgres", async () => {
    const account = await createAccount(
      { customerId: `redis-fault-${suffix}`, currency: "USD", initialBalanceMinor: "321" },
      `redis-fault-${suffix}`,
    );

    // Null client simulates a failed Redis connection; the read must not depend on cache.
    const wallet = await getWalletCached(account.wallet.id, null);
    expect(wallet.balanceMinor).toBe("321");

    const corruptCache = {
      get: async () => "not-json",
      del: async () => 1,
      set: async () => "OK",
    } as unknown as RedisClientType;
    const recovered = await getWalletCached(account.wallet.id, corruptCache);
    expect(recovered.balanceMinor).toBe("321");
  });
});
