import { env } from "@lab/config";
import { type DomainEvent, eventPartitionKey, parseDomainEvent } from "@lab/contracts";
import { closeDatabase, db, type Transaction } from "@lab/database";
import { getProducer, type Producer, waitForKafka } from "@lab/messaging";
import { createLogger, metrics, startMetricsServer } from "@lab/observability";
import {
  claimBatch,
  markFailed,
  markPublished,
  type OutboxRow,
  type OutboxSource,
  pendingCount,
  retryTimestamp,
} from "@lab/outbox";
import { errorText, newId, sleep } from "@lab/shared";
import { ZodError } from "zod";

const log = createLogger("outbox-relay");
const sources: OutboxSource[] = ["accounts", "transfers"];

function headersFor(event: DomainEvent): Record<string, string> {
  return {
    eventId: event.eventId,
    eventType: event.eventType,
    schemaVersion: String(event.version),
    correlationId: event.correlationId,
    occurredAt: event.occurredAt,
  };
}

async function publishDead(
  producer: Producer,
  source: OutboxSource,
  row: OutboxRow,
  reason: string,
): Promise<void> {
  await producer.send({
    topic: env.LAB_KAFKA_TOPIC_DLQ,
    messages: [
      {
        key: row.aggregateId,
        value: JSON.stringify({
          eventId: newId("dlq"),
          originalEventId: row.id,
          source,
          reason: reason.slice(0, 500),
          payload: row.payload,
        }),
        headers: { source, eventType: row.eventType, deadReason: reason.slice(0, 200) },
      },
    ],
  });
  metrics.kafkaDlq.inc({ topic: row.topic });
}

export async function handleRow(
  producer: Producer,
  source: OutboxSource,
  row: OutboxRow,
): Promise<void> {
  let event: DomainEvent;
  try {
    event = parseDomainEvent(row.payload);
  } catch (error) {
    await db.transaction(async (tx) => {
      await markFailed(
        tx,
        source,
        row,
        error instanceof ZodError ? "invalid event contract" : errorText(error),
        row.attempts,
        retryTimestamp(row.attempts),
        true,
      );
    });
    await publishDead(producer, source, row, errorText(error));
    metrics.outboxDead.inc({ event_type: row.eventType });
    return;
  }

  try {
    await producer.send({
      topic: row.topic,
      messages: [
        {
          key: eventPartitionKey(event),
          value: JSON.stringify(event),
          headers: headersFor(event),
        },
      ],
    });
    await db.transaction(async (tx: Transaction) => markPublished(tx, source, row.id));
    metrics.outboxPublished.inc({ event_type: event.eventType });
  } catch (error) {
    const attempts = row.attempts + 1;
    const dead = attempts >= env.LAB_MAX_ATTEMPTS;
    await db.transaction(async (tx) => {
      await markFailed(tx, source, row, errorText(error), attempts, retryTimestamp(attempts), dead);
    });
    if (dead) {
      await publishDead(producer, source, row, errorText(error));
      metrics.outboxDead.inc({ event_type: event.eventType });
    }
    log.warn({ eventId: event.eventId, attempts, dead }, "outbox publish failed");
  }
}

async function sweep(producer: Producer): Promise<void> {
  for (const source of sources) {
    const rows = await claimBatch(source, env.LAB_RELAY_BATCH_SIZE);
    // Kafka round trips dominate relay time. Bounded parallelism keeps the
    // at-least-once semantics of handleRow while preventing a slow broker from
    // turning into a single-message-per-RTT bottleneck.
    for (let index = 0; index < rows.length; index += env.LAB_RELAY_CONCURRENCY) {
      const chunk = rows.slice(index, index + env.LAB_RELAY_CONCURRENCY);
      await Promise.all(
        chunk.map(async (row) => {
          try {
            await handleRow(producer, source, row);
          } catch (error) {
            // One poisoned row must never take down the relay process.
            log.error({ err: errorText(error), eventId: row.id }, "outbox row failed unexpectedly");
          }
        }),
      );
    }
    metrics.outboxPending.set(await pendingCount(source));
  }
}

let stopping = false;

async function main(): Promise<void> {
  await waitForKafka();
  const producer = await getProducer();
  const metricsServer = startMetricsServer(env.LAB_METRICS_RELAY_PORT, "outbox-relay");
  log.info({ intervalMs: env.LAB_RELAY_INTERVAL_MS }, "outbox relay started");

  while (!stopping) {
    try {
      await sweep(producer);
    } catch (error) {
      log.error({ err: errorText(error) }, "relay sweep failed");
    }
    await sleep(env.LAB_RELAY_INTERVAL_MS);
  }

  metricsServer.stop();
  await producer.disconnect();
  await closeDatabase();
}

process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

if (import.meta.main) await main();
