# ADR 0003: Transactional outbox with at-least-once Kafka delivery

- Status: accepted
- Date: 2026-11-29

## Context

An API that commits a transfer and then publishes a Kafka event can lose the event
if the process or broker fails between the two operations. Distributed transactions
across Postgres and Kafka are not available in this stack.

## Decision

Write the domain event to an outbox table in the same PostgreSQL transaction as the
transfer. A separate relay publishes events to Kafka, marks them published, and
applies bounded retries with backoff before dead-lettering.

## Consequences

- Transfers do not depend on Kafka availability.
- Consumers must be idempotent because redelivery is possible.
- Outbox rows remain observable as pending/dead state with metrics.
- End-to-end exactly-once is not claimed.
