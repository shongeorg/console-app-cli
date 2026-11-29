import { afterAll, describe, expect, test } from "bun:test";
import { queryWalletProjection } from "@lab/analytics";
import { assertLocalUrl, env } from "@lab/config";
import { closeDatabase, db, transferOutbox } from "@lab/database";
import { getPosting } from "@lab/ledger";
import { createConsumer, type Consumer } from "@lab/messaging";
import { eq } from "drizzle-orm";

const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const apiUrl = env.LAB_API_URL.replace(/\/$/, "");
assertLocalUrl(apiUrl, "LAB_API_URL");

type KafkaEvent = {
  eventType?: string;
  transferId?: string;
  occurredAt?: string;
  amountMinor?: string;
};

async function waitFor<T>(
  read: () => Promise<T | undefined>,
  ready: (value: T) => boolean,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined && ready(value)) return value;
    await Bun.sleep(250);
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}

afterAll(async () => {
  await closeDatabase();
});

describe("end-to-end pipeline", () => {
  test(
    "API -> Postgres outbox -> Kafka -> DynamoDB projection",
    async () => {
      let consumer: Consumer | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let transferId = "";

      try {
        consumer = createConsumer(`lab-e2e-${suffix}`);
        await consumer.connect();
        await consumer.subscribe({
          topic: env.LAB_KAFKA_TOPIC_TRANSFERS,
          fromBeginning: false,
        });

        const kafkaEvent = new Promise<KafkaEvent>((resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Kafka event was not delivered")), 45_000);
          void consumer
            ?.run({
              eachMessage: async ({ message }) => {
                const raw = message.value?.toString("utf8");
                if (!raw) return;
                try {
                  const event = JSON.parse(raw) as KafkaEvent;
                  if (event.transferId === transferId && timer) {
                    clearTimeout(timer);
                    timer = null;
                    resolve(event);
                  }
                } catch {
                  // Ignore malformed messages from other test runs.
                }
              },
            })
            .catch((error: unknown) => {
              if (timer) clearTimeout(timer);
              reject(error);
            });
        });
        await Bun.sleep(1500); // let the consumer join the group before writing

        const seed = Math.floor(Math.random() * 1_000_000_000);
        const setup = await fetch(`${apiUrl}/load/setup`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-correlation-id": `e2e-setup-${suffix}` },
          body: JSON.stringify({ wallets: 2, seed, openingBalanceMinor: "1000000" }),
          signal: AbortSignal.timeout(15_000),
        });
        expect(setup.status).toBe(200);
        const { walletIds } = (await setup.json()) as { walletIds?: string[] };
        expect(walletIds?.length).toBeGreaterThanOrEqual(2);
        const sourceWalletId = walletIds?.[0] as string;
        const destinationWalletId = walletIds?.[1] as string;

        const idempotencyKey = `e2e-${suffix}`;
        const response = await fetch(`${apiUrl}/transfers`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": idempotencyKey,
            "x-correlation-id": idempotencyKey,
          },
          body: JSON.stringify({
            sourceWalletId,
            destinationWalletId,
            amountMinor: "100",
            currency: "USD",
          }),
          signal: AbortSignal.timeout(15_000),
        });
        expect(response.status).toBe(201);
        const transfer = (await response.json()) as { id?: string; state?: string };
        transferId = transfer.id ?? "";
        expect(transferId).not.toBe("");
        expect(transfer.state).toBe("posted");

        const event = await kafkaEvent;
        expect(event.eventType).toBe("transfer.posted.v1");
        expect(event.amountMinor).toBe("100");
        expect(typeof event.occurredAt).toBe("string");

        const outboxRow = await waitFor(
          async () => {
            const [row] = await db
              .select()
              .from(transferOutbox)
              .where(eq(transferOutbox.aggregateId, transferId))
              .limit(1);
            return row;
          },
          (row) => row.status === "published",
          30_000,
        );
        expect(outboxRow.status).toBe("published");

        const posting = await getPosting(transferId);
        expect(posting.entries).toHaveLength(2);
        expect(posting.amountMinor).toBe("100");

        const day = (event.occurredAt as string).slice(0, 10);
        const projection = await waitFor(
          async () => {
            const [item] = await queryWalletProjection(sourceWalletId, { day });
            return item;
          },
          (item) => Number(item.debitMinor ?? 0) >= 100,
          45_000,
        );
        expect(Number(projection.debitMinor)).toBe(100);
        expect(Number(projection.eventCount)).toBeGreaterThanOrEqual(1);
      } finally {
        if (timer) clearTimeout(timer);
        await consumer?.disconnect().catch(() => null);
      }
    },
    120_000,
  );
});
