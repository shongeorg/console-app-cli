import { randomUUID } from "node:crypto";
import { env } from "@finflow/config";
import { checkDatabase, db, outbox } from "@finflow/database";
import { assertInternalCall, createHealthActions } from "@finflow/shared";
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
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
  "usage.recorded",
  "notification.created",
  "webhook.delivery.requested",
]);

const kafka = new Kafka({
  clientId: "finflow-outbox",
  brokers: env.KAFKA_BOOTSTRAP_SERVERS.split(",").map((broker) => broker.trim()),
  retry: { retries: 10 },
});

// Unique per process so an expired lease cannot be released by another replica
// that happens to share the configured logical worker name.
const workerId = `${env.OUTBOX_WORKER_ID}:${process.pid}:${randomUUID().slice(0, 8)}`;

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

function backoffMs(attempts: number): number {
  const exponential = env.OUTBOX_RETRY_BASE_MS * 2 ** Math.min(attempts, 10);
  return Math.min(exponential, env.OUTBOX_RETRY_MAX_MS);
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 1000);
}

async function markPublished(row: OutboxRow): Promise<void> {
  await db
    .update(outbox)
    .set({
      publishedAt: new Date(),
      status: "sent",
      lockedAt: null,
      lockedBy: null,
      nextAttemptAt: null,
      deadLetteredAt: null,
      attempts: 0,
      lastError: null,
    })
    .where(and(eq(outbox.id, row.id), eq(outbox.lockedBy, workerId)));
}

async function markFailed(row: OutboxRow, error: unknown): Promise<void> {
  await db
    .update(outbox)
    .set({
      status: "pending",
      lockedAt: null,
      lockedBy: null,
      attempts: sql`${outbox.attempts} + 1`,
      nextAttemptAt: new Date(Date.now() + backoffMs(row.attempts)),
      lastError: errorMessage(error),
    })
    .where(and(eq(outbox.id, row.id), eq(outbox.lockedBy, workerId)));
}

async function deadLetter(row: OutboxRow, error: unknown): Promise<void> {
  if (!producer) return;
  const reason = errorMessage(error);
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
    .set({
      publishedAt: new Date(),
      status: "dead",
      lockedAt: null,
      lockedBy: null,
      nextAttemptAt: null,
      deadLetteredAt: new Date(),
      attempts: sql`${outbox.attempts} + 1`,
      lastError: `DLQ: ${reason}`,
    })
    .where(and(eq(outbox.id, row.id), eq(outbox.lockedBy, workerId)));
}

/**
 * Claim a batch atomically. `FOR UPDATE SKIP LOCKED` is what makes multiple
 * outbox replicas safe: a row locked by one worker is invisible to the others.
 * Rows stuck behind a crashed worker become claimable once the lease expires.
 */
async function claimPending(): Promise<OutboxRow[]> {
  const staleBefore = new Date(Date.now() - env.OUTBOX_LOCK_MS);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(
        and(
          eq(outbox.status, "pending"),
          isNull(outbox.publishedAt),
          or(isNull(outbox.nextAttemptAt), lte(outbox.nextAttemptAt, new Date())),
          or(isNull(outbox.lockedAt), lt(outbox.lockedAt, staleBefore)),
        ),
      )
      .orderBy(asc(outbox.createdAt), asc(outbox.id))
      .limit(env.OUTBOX_BATCH_SIZE)
      .for("update", { skipLocked: true });

    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    await tx
      .update(outbox)
      .set({ status: "claimed", lockedAt: new Date(), lockedBy: workerId })
      .where(inArray(outbox.id, ids));
    return rows;
  });
}

async function renewLease(row: OutboxRow): Promise<void> {
  await db
    .update(outbox)
    .set({ lockedAt: new Date() })
    .where(and(eq(outbox.id, row.id), eq(outbox.lockedBy, workerId)));
}

async function publishPending(): Promise<void> {
  if (publishing || !producer) return;
  publishing = true;
  try {
    const rows = await claimPending();
    for (const row of rows) {
      await renewLease(row);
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
        if (row.attempts + 1 >= env.OUTBOX_MAX_ATTEMPTS) {
          try {
            await deadLetter(row, error);
          } catch (dlqError) {
            await markFailed(row, dlqError);
          }
        } else {
          await markFailed(row, error);
        }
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
    consumer = kafka.consumer({ groupId: env.OUTBOX_CONSUMER_GROUP });
  },
  async started() {
    const admin = kafka.admin();
    await admin.connect();
    const desiredTopics = [...new Set([...topics, env.KAFKA_TOPIC_RETRY, env.KAFKA_TOPIC_DLQ])];
    const existing = new Set(await admin.listTopics());
    const missing = desiredTopics.filter((topic) => !existing.has(topic));
    if (missing.length > 0) {
      await admin.createTopics({
        waitForLeaders: true,
        topics: missing.map((topic) => ({
          topic,
          numPartitions: env.KAFKA_TOPIC_PARTITIONS,
          replicationFactor: env.KAFKA_TOPIC_REPLICATION_FACTOR,
        })),
      });
    }
    // Existing topics may have been created with fewer partitions. Kafkajs
    // createTopics does not reliably grow them, so do it explicitly before
    // the consumer joins the group.
    const metadata = await admin.fetchTopicMetadata({ topics: desiredTopics });
    const toGrow = metadata.topics
      .filter((topic) => topic.partitions.length < env.KAFKA_TOPIC_PARTITIONS)
      .map((topic) => ({
        topic: topic.name,
        count: env.KAFKA_TOPIC_PARTITIONS,
      }));
    if (toGrow.length > 0) await admin.createPartitions({ topicPartitions: toGrow });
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
        // Consumers stay replay-safe: business services dedupe by eventId.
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
      return { published: true, workerId };
    },
  },
};
