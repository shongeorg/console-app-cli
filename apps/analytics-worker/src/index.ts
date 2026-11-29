import { processEvent } from "@lab/analytics";
import { env } from "@lab/config";
import { parseDomainEvent } from "@lab/contracts";
import { closeDatabase } from "@lab/database";
import { createConsumer, getProducer, kafka, waitForKafka } from "@lab/messaging";
import { createLogger, metrics, startMetricsServer } from "@lab/observability";
import { backoffDelay, errorText, sleep } from "@lab/shared";
import type { KafkaMessage } from "kafkajs";
import { ZodError } from "zod";

const log = createLogger("analytics-worker");
const topics = [
  env.LAB_KAFKA_TOPIC_TRANSFERS,
  env.LAB_KAFKA_TOPIC_ACCOUNTS,
  env.LAB_KAFKA_TOPIC_RETRY,
];

let stopping = false;

function headersOf(message: KafkaMessage): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(message.headers ?? {})) {
    if (value === undefined || value === null) continue;
    const first = Array.isArray(value) ? value[0] : value;
    if (first === undefined || first === null) continue;
    result[key] = typeof first === "string" ? first : first.toString("utf8");
  }
  return result;
}

async function sendDlq(
  producer: Awaited<ReturnType<typeof getProducer>>,
  topic: string,
  value: string | null,
  key: string | null,
  headers: Record<string, string>,
  reason: string,
): Promise<void> {
  await producer.send({
    topic: env.LAB_KAFKA_TOPIC_DLQ,
    messages: [
      {
        key: key ?? "unknown",
        value: JSON.stringify({
          sourceTopic: topic,
          originalKey: key,
          originalValue: value,
          reason: reason.slice(0, 500),
        }),
        headers: { ...headers, deadReason: reason.slice(0, 200) },
      },
    ],
  });
  metrics.kafkaDlq.inc({ topic });
}

export async function handleMessage(
  producer: Awaited<ReturnType<typeof getProducer>>,
  topic: string,
  message: KafkaMessage,
): Promise<void> {
  metrics.kafkaConsumed.inc({ topic, consumer_group: env.LAB_KAFKA_CONSUMER_GROUP });
  const headers = headersOf(message);
  const key =
    typeof message.key === "string" ? message.key : (message.key?.toString("utf8") ?? null);
  const value =
    typeof message.value === "string" ? message.value : (message.value?.toString("utf8") ?? null);

  try {
    if (!value) throw new Error("empty Kafka message");
    const event = parseDomainEvent(JSON.parse(value));
    await processEvent(event);
  } catch (error) {
    const reason = error instanceof ZodError ? "invalid event contract" : errorText(error);
    metrics.consumerFailures.inc({ topic });
    if (topic === env.LAB_KAFKA_TOPIC_RETRY) {
      await sendDlq(producer, topic, value, key, headers, reason);
      return;
    }

    metrics.kafkaRetries.inc({ topic });
    await sleep(backoffDelay(0));
    await producer.send({
      topic: env.LAB_KAFKA_TOPIC_RETRY,
      messages: [
        {
          key: key ?? "unknown",
          value,
          headers: {
            ...headers,
            sourceTopic: topic,
            retryAttempt: "1",
            retryReason: reason.slice(0, 200),
          },
        },
      ],
    });
  }
}

export async function recordLag(
  admin: ReturnType<typeof kafka.admin>,
  groupId = env.LAB_KAFKA_CONSUMER_GROUP,
): Promise<void> {
  for (const topic of topics.slice(0, 2)) {
    try {
      const [watermarks, offsets] = await Promise.all([
        admin.fetchTopicOffsets(topic),
        admin.fetchOffsets({ groupId, topics: [topic] }),
      ]);
      const committed = new Map(
        (offsets[0]?.partitions ?? []).map(
          (entry: { partition: number; offset: string }) =>
            [String(entry.partition), String(entry.offset)] as const,
        ),
      );
      for (const watermark of watermarks) {
        const current = committed.get(String(watermark.partition)) ?? "0";
        const lag = Math.max(0, Number(watermark.high) - Number(current));
        metrics.kafkaConsumerLag.set({ topic, partition: String(watermark.partition) }, lag);
      }
    } catch (error) {
      log.warn({ topic, err: errorText(error) }, "consumer lag unavailable");
    }
  }
}

async function main(): Promise<void> {
  await waitForKafka();
  const producer = await getProducer();
  const consumer = createConsumer(env.LAB_KAFKA_CONSUMER_GROUP);
  const admin = kafka.admin();
  await admin.connect();
  await consumer.connect();

  // The live worker continues from committed offsets. Full historical replay
  // is an explicit operation (`bun run projection:rebuild`) so restarts do not
  // turn every integration run into a race against a 100k-event backlog.
  for (const topic of topics) {
    await consumer.subscribe({ topic, fromBeginning: false });
  }

  const metricsServer = startMetricsServer(env.LAB_METRICS_ANALYTICS_PORT, "analytics-worker");
  const lagTimer = setInterval(() => void recordLag(admin), 10_000);

  await consumer.run({
    autoCommit: false,
    eachBatchAutoResolve: false,
    eachBatch: async ({ batch, resolveOffset, heartbeat, isStale }) => {
      // DynamoDB Local round trips dominate replay time. Projections use
      // conditional puts plus atomic ADD updates, so messages are idempotent
      // and safe to process with bounded concurrency inside one partition.
      let lastProcessed: KafkaMessage | null = null;
      for (let index = 0; index < batch.messages.length; index += env.LAB_ANALYTICS_CONCURRENCY) {
        if (stopping || isStale()) break;
        const chunk = batch.messages.slice(index, index + env.LAB_ANALYTICS_CONCURRENCY);
        await Promise.all(
          chunk.map(async (message) => {
            await handleMessage(producer, batch.topic, message);
            resolveOffset(message.offset);
          }),
        );
        lastProcessed = chunk.at(-1) ?? null;
        await heartbeat();
      }
      if (lastProcessed && !isStale()) {
        await consumer.commitOffsets([
          {
            topic: batch.topic,
            partition: batch.partition,
            offset: (BigInt(lastProcessed.offset) + 1n).toString(),
          },
        ]);
      }
    },
  });

  log.info({ topics, groupId: env.LAB_KAFKA_CONSUMER_GROUP }, "analytics worker started");

  const shutdown = async () => {
    stopping = true;
    clearInterval(lagTimer);
    await consumer.disconnect();
    await producer.disconnect();
    await admin.disconnect();
    metricsServer.stop();
    await closeDatabase();
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

if (import.meta.main) await main();
