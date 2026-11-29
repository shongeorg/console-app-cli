import { type Consumer, Kafka, logLevel, type Producer } from "kafkajs";

export type { Consumer, Producer } from "kafkajs";

import { env } from "@lab/config";
import { createLogger } from "@lab/observability";
import { sleep } from "@lab/shared";

const log = createLogger("kafka");

export const kafka = new Kafka({
  clientId: "distributed-systems-lab",
  brokers: env.LAB_KAFKA_BROKERS,
  logLevel: logLevel.WARN,
  retry: {
    initialRetryTime: 200,
    retries: 8,
    maxRetryTime: 5_000,
  },
});

let producerPromise: Promise<Producer | null> | null = null;

export async function getProducer(): Promise<Producer> {
  if (!producerPromise) {
    const producer = kafka.producer({ maxInFlightRequests: 10 });
    producerPromise = producer
      .connect()
      .then(() => producer)
      .catch((error) => {
        producerPromise = null;
        throw error;
      });
  }
  const producer = await producerPromise;
  if (!producer) throw new Error("kafka producer unavailable");
  return producer;
}

export function createConsumer(groupId: string): Consumer {
  return kafka.consumer({
    groupId,
    sessionTimeout: 10_000,
    heartbeatInterval: 3_000,
    maxWaitTimeInMs: 500,
  });
}

export async function ensureTopics(): Promise<void> {
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const topics = [
      env.LAB_KAFKA_TOPIC_TRANSFERS,
      env.LAB_KAFKA_TOPIC_ACCOUNTS,
      env.LAB_KAFKA_TOPIC_RETRY,
      env.LAB_KAFKA_TOPIC_DLQ,
    ].filter((topic, index, all) => all.indexOf(topic) === index);

    const missing = topics.filter((topic) => !existing.has(topic));
    if (missing.length === 0) return;
    await admin.createTopics({
      waitForLeaders: true,
      timeout: 20_000,
      topics: missing.map((topic) => ({
        topic,
        numPartitions: 6,
        replicationFactor: 1,
        configEntries: [
          { name: "retention.ms", value: String(24 * 60 * 60 * 1000) },
          { name: "cleanup.policy", value: "delete" },
        ],
      })),
    });
    log.info({ topics: missing }, "kafka topics created");
  } finally {
    await admin.disconnect();
  }
}

export async function waitForKafka(attempts = 30): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await ensureTopics();
      return;
    } catch (error) {
      if (attempt === attempts) throw error;
      log.warn({ attempt, err: (error as Error).message }, "waiting for kafka");
      await sleep(1_000);
    }
  }
}
