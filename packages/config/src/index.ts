import { z } from "zod";

const csv = z
  .string()
  .min(1)
  .default("127.0.0.1:9094")
  .transform((value) =>
    value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );

const positiveInt = z.coerce.number().int().positive();

const envSchema = z.object({
  LAB_POSTGRES_USER: z.string().min(1).default("lab"),
  LAB_POSTGRES_PASSWORD: z.string().min(1).default("lab"),
  LAB_POSTGRES_DB: z.string().min(1).default("lab_dev"),
  LAB_POSTGRES_PORT: positiveInt.default(5432),
  LAB_DATABASE_URL: z.string().min(1).default("postgres://lab:lab@127.0.0.1:5432/lab_dev"),
  LAB_DB_POOL_MAX: positiveInt.default(80),

  LAB_REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379"),

  LAB_KAFKA_BROKERS: csv,
  LAB_KAFKA_TOPIC_TRANSFERS: z.string().min(1).default("lab.transfers.v1"),
  LAB_KAFKA_TOPIC_ACCOUNTS: z.string().min(1).default("lab.accounts.v1"),
  LAB_KAFKA_TOPIC_RETRY: z.string().min(1).default("lab.retry.v1"),
  LAB_KAFKA_TOPIC_DLQ: z.string().min(1).default("lab.dlq.v1"),
  LAB_KAFKA_CONSUMER_GROUP: z.string().min(1).default("lab-analytics-v1"),
  LAB_KAFKA_STREAM_CONSUMER_GROUP: z.string().min(1).default("lab-stream-v1"),

  LAB_DYNAMODB_ENDPOINT: z.string().min(1).default("http://127.0.0.1:8000"),
  LAB_DYNAMODB_REGION: z.string().min(1).default("us-east-1"),
  LAB_DYNAMODB_ACCESS_KEY_ID: z.string().min(1).default("local"),
  LAB_DYNAMODB_SECRET_ACCESS_KEY: z.string().min(1).default("local"),
  LAB_DYNAMODB_PROJECTIONS_TABLE: z.string().min(1).default("lab_analytics_projections"),
  LAB_DYNAMODB_PROCESSED_TABLE: z.string().min(1).default("lab_processed_events"),

  LAB_API_PORT: positiveInt.default(3000),
  LAB_STREAM_PORT: positiveInt.default(3004),
  LAB_METRICS_RELAY_PORT: positiveInt.default(9465),
  LAB_METRICS_ANALYTICS_PORT: positiveInt.default(9466),
  LAB_API_URL: z.string().min(1).default("http://127.0.0.1:3000"),
  LAB_STREAM_URL: z.string().min(1).default("http://127.0.0.1:3004"),

  LAB_RATE_LIMIT_PER_MINUTE: positiveInt.default(300000),
  LAB_RELAY_BATCH_SIZE: positiveInt.default(500),
  LAB_RELAY_CONCURRENCY: positiveInt.default(64),
  LAB_RELAY_INTERVAL_MS: positiveInt.default(100),
  LAB_ANALYTICS_CONCURRENCY: positiveInt.default(64),
  LAB_MAX_ATTEMPTS: positiveInt.default(5),
  LAB_STREAM_BUFFER_SIZE: positiveInt.default(500),
  LAB_STREAM_CLIENT_QUEUE_SIZE: positiveInt.default(100),

  LAB_LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  LAB_LOAD_SEED: z.coerce.number().int().default(20261129),
});

export const env = envSchema.parse(process.env);

export type Env = typeof env;

const localHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal"]);

export function isLocalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return localHosts.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function assertLocalUrl(value: string, label = "target"): URL {
  if (!isLocalUrl(value)) {
    throw new Error(
      `${label} must be a local development URL (localhost, 127.0.0.1 or host.docker.internal)`,
    );
  }
  return new URL(value);
}

export function dockerTarget(value: string): string {
  const url = assertLocalUrl(value, "API_URL");
  if (url.hostname === "127.0.0.1" || url.hostname.toLowerCase() === "localhost") {
    url.hostname = "host.docker.internal";
  }
  return url.toString().replace(/\/$/, "");
}
