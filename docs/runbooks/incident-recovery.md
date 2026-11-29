# Runbook: failure and recovery

This runbook covers local-lab incident simulations. It is not for production.

## Outbox backlog

Symptoms: `lab_outbox_events_pending` grows, `lab_outbox_events_published_total`
stops increasing, transfer API remains healthy.

1. Check Kafka health: `docker compose ps kafka`.
2. Check relay logs for `outbox publish failed` and broker errors.
3. Confirm transfers are still succeeding; events are stored in Postgres, so they
   are not lost.
4. After Kafka recovers, restart `bun run relay`. Pending rows have `nextAttemptAt`
   set with exponential backoff up to 60s; the loop claims due rows every
   `LAB_RELAY_INTERVAL_MS` (100ms default).
5. Rows reaching `LAB_MAX_ATTEMPTS` become `dead` and are published to `lab.dlq.v1`.
   Inspect them with a Kafka consumer or the relay's `lab_outbox_events_dead_total`.

## Kafka consumer lag

Symptoms: `lab_kafka_consumer_lag` grows, DynamoDB projections stop advancing.

1. Check `lab_kafka_messages_consumed_total` and `lab_kafka_consumer_failures_total`.
2. Check DynamoDB Local availability at `http://127.0.0.1:8000`.
3. Restart `bun run analytics`. It subscribes from the committed offsets; duplicate
   events are handled by the conditional `processed-events` write.
4. If malformed events caused retries, inspect `lab.retry.v1`; after retry failure
   they land in `lab.dlq.v1` with a `deadReason` header.

## Redis unavailable

Symptoms: `redis unavailable` warnings, slower wallet reads, rate-limit counters reset.

- This is a tolerated degradation. `getWalletCached` reads PostgreSQL when the Redis
  client is unavailable or the cached value is corrupt.
- Restart `redis` with `docker compose up -d redis` if you want the cache back.
- No data repair is needed; Redis is disposable.

## DynamoDB projection loss

DynamoDB Local runs in memory. After a container restart:

1. `bun run db:migrate` recreates the tables.
2. Projections rebuild from events/Postgres; authoritative balances are unaffected.
3. Confirm `lab_dynamodb_writes_total` increases after new transfers.

## SSE fan-out problems

Symptoms: `load:stream` reports missed events or replay duplicates.

- Check `lab_stream_connections_active` and `lab_stream_events_dropped_total`.
- Slow clients are disconnected when their bounded queue fills; reconnect with
  `Last-Event-ID` to replay buffered events after the cursor.
- The buffer is `LAB_STREAM_BUFFER_SIZE` (500) events; cursors older than that are
  intentionally not replayed.
- Re-run `bun run load:stream --clients 20 --events 20` after fixing the consumer.

## 100k load failure

Symptoms: `bun run load:100k` exits non-zero.

- Inspect `artifacts/load/100k-<runId>.json`.
- `iterations !== 100000` means k6 hit `maxDuration` or aborted; check API/DB health.
- `failedRequests > 0` or `errors.server > 0` means transfers were rejected; check
  rate limiting, Postgres connections, and outbox backlog.
- Any `thresholds.*.ok === false` means the run did not meet the p95/error-rate bar.
- Only re-run after restoring health; do not lower thresholds to force a pass.
