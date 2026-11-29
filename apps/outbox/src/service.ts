import { env } from "@finflow/config";
import { checkDatabase, db, outbox } from "@finflow/database";
import { assertInternalCall, createHealthActions } from "@finflow/shared";
import { asc, eq, isNull, sql } from "drizzle-orm";
import { type Consumer, Kafka, type Producer } from "kafkajs";
import type { Context, ServiceSchema } from "moleculer";

const topics = [
  env.KAFKA_TOPIC_PAYMENTS,
  env.KAFKA_TOPIC_TRANSACTIONS,
  env.KAFKA_TOPIC_LEDGER,
  env.KAFKA_TOPIC_NOTIFICATIONS,
  env.KAFKA_TOPIC_BILLING,
];

const allowedEvents = new Set([
  "payment.created",
  "payment.authorized",
  "payment.completed",
  "payment.cancelled",
  "payment.refunded",
  "transaction.created",
  "transaction.updated",
  "transaction.reversed",
  "ledger.entry.created",
  "ledger.posted",
  "ledger.reversed",
  "subscription.changed",
  "notification.created",
  "webhook.delivery.requested",
]);

const kafka = new Kafka({
  clientId: "finflow-outbox",
  brokers: env.KAFKA_BOOTSTRAP_SERVERS.split(",").map((broker) => broker.trim()),
  retry: { retries: 10 },
});

let producer: Producer | undefined;
let consumer: Consumer | undefined;
let pollTimer: NodeJS.Timeout | undefined;
let publishing = false;

type OutboxRow = typeof outbox.$inferSelect;

function messageHeaders(row: OutboxRow): Record<string, string> {
  return {
    eventType: row.eventType,
    eventVersion: String(row.eventVersion),
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    correlationId: String((row.payload as Record<string, unknown>).correlationId ?? ""),
  };
}

async function markPublished(row: OutboxRow): Promise<void> {
  await db
    .update(outbox)
    .set({ publishedAt: new Date(), attempts: 0, lastError: null })
    .where(eq(outbox.id, row.id));
}

async function markFailed(row: OutboxRow, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await db
    .update(outbox)
    .set({ attempts: sql`${outbox.attempts} + 1`, lastError: message.slice(0, 1000) })
    .where(eq(outbox.id, row.id));
}

async function deadLetter(row: OutboxRow, error: unknown): Promise<void> {
  if (!producer) return;
  const reason = error instanceof Error ? error.message : String(error);
  await producer.send({
    topic: env.KAFKA_TOPIC_DLQ,
    messages: [
      {
        key: row.partitionKey,
        value: JSON.stringify({ outboxId: row.id, payload: row.payload, reason }),
        headers: { ...messageHeaders(row), originalTopic: row.topic },
      },
    ],
  });
  await db
    .update(outbox)
    .set({ publishedAt: new Date(), attempts: row.attempts + 1, lastError: `DLQ: ${reason}` })
    .where(eq(outbox.id, row.id));
}

async function publishPending(): Promise<void> {
  if (publishing || !producer) return;
  publishing = true;
  try {
    const rows = await db
      .select()
      .from(outbox)
      .where(isNull(outbox.publishedAt))
      .orderBy(asc(outbox.createdAt), asc(outbox.id))
      .limit(env.OUTBOX_BATCH_SIZE);

    for (const row of rows) {
      try {
        await producer.send({
          topic: row.topic,
          messages: [
            {
              key: row.partitionKey,
              value: JSON.stringify(row.payload),
              headers: messageHeaders(row),
            },
          ],
        });
        await markPublished(row);
      } catch (error) {
        if (row.attempts >= 9) await deadLetter(row, error);
        else await markFailed(row, error);
      }
    }
  } finally {
    publishing = false;
  }
}

export const outboxService: ServiceSchema = {
  name: "outbox",
  async created() {
    producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
    consumer = kafka.consumer({ groupId: "finflow-outbox-relay" });
  },
  async started() {
    const admin = kafka.admin();
    await admin.connect();
    await admin.createTopics({
      waitForLeaders: true,
      topics: [...new Set([...topics, env.KAFKA_TOPIC_DLQ])].map((topic) => ({
        topic,
        numPartitions: 1,
        replicationFactor: 1,
      })),
    });
    await admin.disconnect();

    if (!producer || !consumer) throw new Error("Kafka clients are not initialized");
    await producer.connect();
    await consumer.connect();
    for (const topic of topics) await consumer.subscribe({ topic, fromBeginning: true });

    await consumer.run({
      eachMessage: async ({ message }) => {
        const eventType = message.headers?.eventType?.toString();
        if (!eventType || !allowedEvents.has(eventType)) return;
        const raw = message.value?.toString() ?? "{}";
        const payload = JSON.parse(raw) as Record<string, unknown>;
        await this.broker.emit(eventType, payload);
      },
    });

    await publishPending();
    pollTimer = setInterval(() => void publishPending(), env.OUTBOX_POLL_INTERVAL_MS);
    pollTimer.unref?.();
  },
  async stopped() {
    if (pollTimer) clearInterval(pollTimer);
    await consumer?.disconnect();
    await producer?.disconnect();
  },
  actions: {
    ...createHealthActions("outbox", {
      readiness: async () => (await checkDatabase()) && Boolean(producer && consumer),
    }),
    async publishNow(ctx: Context) {
      assertInternalCall(ctx);
      await publishPending();
      return { published: true };
    },
  },
};
