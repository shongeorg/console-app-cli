# Data model

## PostgreSQL schemas

Schemas are used as service boundaries rather than sharing one flat namespace.

### `accounts`

- `accounts(id, customer_id, currency, status, created_at)`
- `wallets(id, account_id, currency, balance_minor bigint, version, created_at, updated_at)`
  - `CHECK (balance_minor >= 0)`
  - index on `account_id`
- `outbox(id, aggregate_id, event_type, topic, payload jsonb, attempts, status,
  next_attempt_at, last_error, created_at, published_at)`
  - status: `pending | published | dead`
  - indexes on `(status, next_attempt_at)` and `aggregate_id`

### `transfers`

- `transfers(id, idempotency_key UNIQUE, source_wallet_id, destination_wallet_id,
  amount_minor bigint, currency, state, failure_reason, correlation_id, created_at, updated_at)`
- `outbox` with the same shape as the accounts outbox; owned by the transfers service.

### `ledger`

- `ledger_postings(id, transfer_id, wallet_id, direction, amount_minor bigint, currency, created_at)`
- Exactly two postings per posted transfer: one `debit`, one `credit`, equal amounts.

## Invariants enforced in the database

- Balance checks prevent negative wallets even under concurrent writers.
- `idempotency_key` is unique, so replayed requests cannot create a second transfer.
- Row locks (`FOR UPDATE`) serialize balance updates for the same wallets.
- Amounts are strings of digits at the API boundary and `bigint` in the database;
  parsing rejects decimals and unsafe numbers.

## DynamoDB Local

Tables are created by `bun run db:migrate` (`ensureDynamoTables`):

- `lab_processed_events` — keyed by `eventId`, with `occurredAt` and TTL `expiresAt`.
  A conditional `Put` (`attribute_not_exists(eventId)`) provides event-level dedupe.
- `lab_analytics_projections` — daily wallet buckets keyed by wallet/day with
  debit/credit minor totals and an event count.

DynamoDB is in-memory in Compose because projections are disposable; restart clears
them without affecting balances in PostgreSQL.

## Event contract

Versioned events (`version: 1`) are validated with Zod before publication and consumption:

- `account.created.v1` → `lab.accounts.v1`
- `transfer.posted.v1`, `transfer.failed.v1` → `lab.transfers.v1`
- retry topic: `lab.retry.v1`
- dead-letter topic: `lab.dlq.v1`

Headers carry `eventId`, `eventType`, `schemaVersion`, `correlationId`, and `occurredAt`.
