# System architecture

This lab is a local-only distributed system that models a synthetic high-throughput
financial transaction platform. It is not a production design and handles no real money.

## Components

| Component | Port | Responsibility |
| --- | --- | --- |
| `api-gateway` | 3000 | Elysia HTTP API, validation, idempotency, rate limit, metrics |
| `notification-stream` | 3004 | SSE fan-out with cursor replay, heartbeats, bounded queues |
| `outbox-relay` | 9465 (metrics) | Claims outbox rows and publishes them to Kafka |
| `analytics-worker` | 9466 (metrics) | Consumes events, builds DynamoDB projections, handles retry/DLQ |
| PostgreSQL | 5432 | Authoritative transactional state |
| Redis | 6379 | Disposable wallet cache and local rate-limit counters |
| Kafka (KRaft) | 9094 | Event transport, retry topic, DLQ |
| DynamoDB Local | 8000 | Idempotent read projections |
| Prometheus | 9090 | Metric scraping |
| Grafana | 3001 | Dashboards |

## Write path

1. `POST /transfers` validates the request and requires an `idempotency-key` header.
2. `submitTransfer` opens one PostgreSQL transaction:
   - locks both wallet rows with `SELECT ... FOR UPDATE`;
   - inserts the transfer with a unique idempotency key;
   - writes a double-entry posting (one debit, one credit);
   - updates balances as integer minor units;
   - inserts an outbox event.
3. The HTTP response is returned after the database transaction commits. Kafka is not
   part of the synchronous request path.
4. `outbox-relay` polls both outbox tables, publishes to Kafka, and marks rows published.
   Failed publishes are retried with backoff and eventually dead-lettered.
5. `analytics-worker` consumes events, writes DynamoDB projections with a conditional
   `Put` on `eventId`, and routes malformed/failed messages through retry then DLQ.
6. `notification-stream` consumes the same events and broadcasts SSE frames to local
   clients. Reconnects use `Last-Event-ID` for bounded replay.

## Consistency and guarantees

- PostgreSQL is the only source of truth for balances. Redis and DynamoDB are derived.
- Money is stored as `bigint` minor units. No floating point is used for amounts.
- A transfer and its ledger postings are atomic; a failed transfer has no postings.
- Idempotency keys prevent duplicate transfers and duplicate ledger entries.
- Kafka delivery is at-least-once. Consumers are idempotent; end-to-end exactly-once
  is explicitly not claimed.
- Redis is fail-open: if it is unavailable, reads fall through to PostgreSQL.
- DynamoDB Local runs in memory: projections can be rebuilt from events/Postgres.

## Observability

Metrics use `@prometheus-io/client` and are exposed at `/metrics` on each service.
Key series include `lab_http_requests_total`, `lab_http_request_duration_seconds`,
`lab_outbox_events_pending`, `lab_outbox_events_published_total`,
`lab_kafka_consumer_lag`, `lab_dynamodb_writes_total`, and `lab_stream_connections_active`.
Prometheus scrapes host processes via `host.docker.internal`; `docker-compose.yml`
provides the `extra_hosts` mapping for that name.

## Failure domains

- **API/Postgres outage:** transfers stop; no events are lost because events are
  committed in the same transaction as the transfer.
- **Kafka outage:** transfers still succeed; outbox rows accumulate and drain after
  Kafka recovers.
- **DynamoDB outage:** analytics messages retry and then dead-letter; authoritative
  balances remain correct.
- **Redis outage:** cache misses and rate limiting degrade, but reads and writes work.
- **Slow SSE client:** its bounded queue is dropped after `LAB_STREAM_CLIENT_QUEUE_SIZE`
  frames to protect the broadcaster; the client can reconnect with a cursor.
