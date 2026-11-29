# ADR 0002: PostgreSQL is authoritative; Redis and DynamoDB are derived

- Status: accepted
- Date: 2026-11-29

## Context

Financial balances must not be lost or corrupted by cache/projection failures. The
lab also needs to demonstrate cache-aside reads and event-derived analytics.

## Decision

Store accounts, wallets, transfers, ledger postings, and outbox rows in PostgreSQL
inside one transaction per transfer. Use Redis only as a disposable cache/rate-limit
store and DynamoDB Local only as an idempotent read projection.

## Consequences

- Reads fall through to PostgreSQL when Redis is unavailable or corrupt.
- DynamoDB Local can run in memory; its tables are rebuilt by `db:migrate`.
- Cache staleness is bounded by `CACHE_TTL_SECONDS` and explicit invalidation.
- No balance is ever reconstructed from Kafka or DynamoDB.
