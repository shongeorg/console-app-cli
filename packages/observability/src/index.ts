import { env } from "@lab/config";
import { Counter, collectDefaultMetrics, Gauge, Histogram, Registry } from "@prometheus-io/client";
import pino from "pino";

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export function createLogger(component: string) {
  return pino({
    level: env.LAB_LOG_LEVEL,
    base: { component },
    redact: ["req.headers.authorization", "password", "secret"],
  });
}

export const logger = createLogger("lab");

export const metrics = {
  httpRequests: new Counter({
    name: "lab_http_requests_total",
    help: "HTTP requests handled",
    labelNames: ["method", "route", "status"] as const,
    registers: [registry],
  }),
  httpDuration: new Histogram({
    name: "lab_http_request_duration_seconds",
    help: "HTTP request latency",
    labelNames: ["method", "route"] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] as const,
    registers: [registry],
  }),
  rateLimitRejected: new Counter({
    name: "lab_rate_limit_rejected_total",
    help: "Requests rejected by the local rate limiter",
    registers: [registry],
  }),
  rateLimitDuration: new Histogram({
    name: "lab_rate_limit_duration_seconds",
    help: "Time spent in the Redis-backed request rate limiter",
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] as const,
    registers: [registry],
  }),
  dbConnectionWait: new Histogram({
    name: "lab_db_connection_wait_seconds",
    help: "Time spent waiting for a Postgres pool connection",
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] as const,
    registers: [registry],
  }),
  dbConnectionHold: new Histogram({
    name: "lab_db_connection_hold_seconds",
    help: "Time a reserved Postgres connection is held by a transfer",
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const,
    registers: [registry],
  }),
  dbConnectionsReserved: new Gauge({
    name: "lab_db_connections_reserved",
    help: "Postgres connections currently reserved by API transfers",
    registers: [registry],
  }),
  dbConnectionWaiters: new Gauge({
    name: "lab_db_connection_waiters",
    help: "API transfers currently waiting to reserve a Postgres connection",
    registers: [registry],
  }),
  dbConnectionAcquireTimeouts: new Counter({
    name: "lab_db_connection_acquire_timeouts_total",
    help: "Reserve attempts that timed out (no timeout is configured in the current runtime)",
    registers: [registry],
  }),
  dbConnectionErrors: new Counter({
    name: "lab_db_connection_errors_total",
    help: "Failures while reserving a Postgres connection",
    registers: [registry],
  }),
  transferStageDuration: new Histogram({
    name: "lab_transfer_stage_duration_seconds",
    help: "Transfer submission time by internal stage",
    labelNames: ["stage"] as const,
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const,
    registers: [registry],
  }),
  outboxPublished: new Counter({
    name: "lab_outbox_events_published_total",
    help: "Outbox events published to Kafka",
    labelNames: ["event_type"] as const,
    registers: [registry],
  }),
  outboxDead: new Counter({
    name: "lab_outbox_events_dead_total",
    help: "Outbox events moved to dead state after retry exhaustion",
    labelNames: ["event_type"] as const,
    registers: [registry],
  }),
  outboxPending: new Gauge({
    name: "lab_outbox_events_pending",
    help: "Pending outbox events in the database",
    registers: [registry],
  }),
  kafkaConsumed: new Counter({
    name: "lab_kafka_messages_consumed_total",
    help: "Kafka messages consumed",
    labelNames: ["topic", "consumer_group"] as const,
    registers: [registry],
  }),
  kafkaRetries: new Counter({
    name: "lab_kafka_messages_retried_total",
    help: "Kafka messages scheduled for retry",
    labelNames: ["topic"] as const,
    registers: [registry],
  }),
  kafkaConsumerLag: new Gauge({
    name: "lab_kafka_consumer_lag",
    help: "Approximate Kafka consumer lag by topic and partition",
    labelNames: ["topic", "partition"] as const,
    registers: [registry],
  }),
  kafkaDlq: new Counter({
    name: "lab_kafka_messages_dlq_total",
    help: "Kafka messages routed to the dead-letter topic",
    labelNames: ["topic"] as const,
    registers: [registry],
  }),
  consumerFailures: new Counter({
    name: "lab_kafka_consumer_failures_total",
    help: "Consumer processing failures",
    labelNames: ["topic"] as const,
    registers: [registry],
  }),
  dynamoWrites: new Counter({
    name: "lab_dynamodb_writes_total",
    help: "DynamoDB projection writes",
    labelNames: ["result"] as const,
    registers: [registry],
  }),
  streamConnections: new Gauge({
    name: "lab_stream_connections_active",
    help: "Active SSE client connections",
    registers: [registry],
  }),
  streamEventsDropped: new Counter({
    name: "lab_stream_events_dropped_total",
    help: "Stream events dropped because a client queue was full",
    registers: [registry],
  }),
};

export function startMetricsServer(port: number, component: string) {
  const log = createLogger(component);
  const server = Bun.serve({
    port,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/metrics") {
        return new Response(await registry.metrics(), {
          headers: { "content-type": registry.contentType },
        });
      }
      if (path === "/healthz") return Response.json({ ok: true, component });
      return new Response("Not found", { status: 404 });
    },
  });
  log.info({ port }, "metrics server started");
  return server;
}

export async function readMetrics(): Promise<string> {
  return registry.metrics();
}
