import "dotenv/config";
import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65535);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.string().min(1).default("info"),
  SERVICE_NAME: z.string().min(1).default("finflow"),
  PORT: port.default(3000),
  FINFLOW_API_URL: z.string().url().default("http://127.0.0.1:8080/api/v1"),
  FINFLOW_CLI_API_URL: z.string().url().default("http://127.0.0.1:8080/api/v1"),
  MOLECULER_TRANSPORTER: z.string().min(1).default("redis://127.0.0.1:6379"),
  MOLECULER_NAMESPACE: z.string().min(1).default("finflow"),
  DATABASE_URL: z.string().min(1).default("postgres://finflow:finflow@127.0.0.1:5432/finflow"),
  DATABASE_MAX_CONNECTIONS: port.optional().default(10),
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379"),
  KAFKA_BOOTSTRAP_SERVERS: z.string().min(1).default("127.0.0.1:9092"),
  KAFKA_TOPIC_PAYMENTS: z.string().min(1).default("finflow.payments.v1"),
  KAFKA_TOPIC_TRANSACTIONS: z.string().min(1).default("finflow.transactions.v1"),
  KAFKA_TOPIC_LEDGER: z.string().min(1).default("finflow.ledger.v1"),
  KAFKA_TOPIC_NOTIFICATIONS: z.string().min(1).default("finflow.notifications.v1"),
  KAFKA_TOPIC_BILLING: z.string().min(1).default("finflow.billing.v1"),
  KAFKA_TOPIC_RETRY: z.string().min(1).default("finflow.retry.v1"),
  KAFKA_TOPIC_DLQ: z.string().min(1).default("finflow.dlq.v1"),
  KAFKA_TOPIC_PARTITIONS: z.coerce.number().int().min(1).max(64).default(3),
  KAFKA_TOPIC_REPLICATION_FACTOR: z.coerce.number().int().min(1).max(3).default(1),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
  OUTBOX_WORKER_ID: z.string().min(1).default("outbox-local"),
  OUTBOX_LOCK_MS: z.coerce.number().int().min(1000).default(30_000),
  OUTBOX_RETRY_BASE_MS: z.coerce.number().int().min(100).default(1000),
  OUTBOX_RETRY_MAX_MS: z.coerce.number().int().min(1000).default(60_000),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(9),
  OUTBOX_CONSUMER_GROUP: z.string().min(1).default("finflow-outbox-relay"),
  REALTIME_FANOUT_CHANNEL: z.string().min(1).default("finflow:realtime:fanout"),
  REALTIME_PRESENCE_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(60),
  QUOTA_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(1000).default(60_000),
  OTEL_ENABLED: z.enum(["true", "false"]).default("false"),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().default("http://127.0.0.1:4318"),
  OTEL_SERVICE_NAME: z.string().min(1).default("finflow"),
  JWT_SECRET: z.string().min(16).default("local-only-secret-change-me"),
  JWT_EXPIRES_IN: z.string().min(1).default("15m"),
  REFRESH_TOKEN_EXPIRES_IN: z.string().min(1).default("7d"),
  SECRETS_ENCRYPTION_KEY: z.string().min(16).default("local-only-encryption-key-change-me"),
  MFA_ISSUER: z.string().min(1).default("FinFlow"),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(8),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().min(100).default(5000),
  WEBHOOK_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  NOTIFICATIONS_FROM: z.string().min(1).default("no-reply@finflow.local"),
  DYNAMODB_ENDPOINT: z.string().url().default("http://127.0.0.1:8000"),
  DYNAMODB_REGION: z.string().min(1).default("us-east-1"),
  ANALYTICS_PROJECTIONS_ENABLED: z.enum(["true", "false"]).default("false"),
  FINFLOW_CLI_HISTORY_FILE: z.string().min(1).default(".finflow-cli-history"),
  FINFLOW_CLI_SESSION_FILE: z.string().min(1).default(".finflow-cli-session.json"),
  FINFLOW_CLI_DEBUG: z.enum(["0", "1"]).default("0"),
});

const rawEnv = {
  ...process.env,
  PORT: process.env.PORT ?? process.env.FINFLOW_API_PORT ?? "3000",
};

export const env = envSchema.parse(rawEnv);

export type Env = typeof env;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "host.docker.internal"]);

export function assertLocalUrl(value: string, variableName: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${variableName} must be a valid URL`);
  }
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(`${variableName} must point to a local host`);
  }
  return url;
}
