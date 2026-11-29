# Scalability and operability

## ADR

> **Sync logіка живе в PostgreSQL, realtime лише інвалідує, Kafka лише розподіляє, клієнт лише оптимістично відображає.**

Масштабувати потрібно окремо gateway, realtime, outbox relay, functions та read-model. У них різні профілі навантаження, тому горизонтальне масштабування «всіх сервісів однаково» не працює.

## Outbox relay

`apps/outbox/src/service.ts` тепер працює з leases:

1. `claimPending()` у транзакції вибирає пакет через `FOR UPDATE SKIP LOCKED`.
2. Рядок отримує `status = claimed`, `locked_at`, `locked_by = <workerId>`; `workerId` унікальний для процесу.
3. Перед кожним `producer.send()` lease оновлюється. Після успіху — `sent`; при помилці — `pending` з `nextAttemptAt = now + backoff`.
4. Після `OUTBOX_MAX_ATTEMPTS` подія йде в DLQ, рядок стає `dead`.
5. Завислі leases (`locked_at < now - OUTBOX_LOCK_MS`) знову стають доступними.

Ключ партиціонування Kafka береться з `partitionKey` рядка, тому події одного tenant/project зберігають порядок. Topics створюються з `KAFKA_TOPIC_PARTITIONS` / `KAFKA_TOPIC_REPLICATION_FACTOR`; для локального single-broker стеку RF залишається 1.

Доставка **at-least-once**: crash між `send()` і `markPublished()` може повторити подію. Споживачі зобов'язані бути ідемпотентними за `eventId`; фінансові сервіси вже дотримуються цього правила.

## Realtime

Кожен realtime-вузол:

- публікує подію в Redis channel `REALTIME_FANOUT_CHANNEL`;
- доставляє її локально собі;
- отримує події інших вузлів через власного pub/sub-підписника і віддає їх лише своїм сокетам у rooms `user:*` / `org:*`.

Це дає cross-node fanout без Socket.IO Redis adapter і без sticky sessions. Dedupe подій спільний для всіх вузлів (Redis SET NX), presence — ephemeral TTL-ключі, не джерело істини. WebSocket залишається каналом інвалідації: клієнт потім тягне delta через HTTP.

## Що ще потрібно до виробничого масштабу

- PgBouncer transaction pooling, read replica для Dashboard/Analytics/Usage.
- Партиціонування `outbox`, change log, `usage_events`, `audit_log` за tenant/project + month; TTL старих change log.
- Sync індекси `(project_id, revision, id)` та `(project_id, mutation_id) UNIQUE`.
- Usage metering через outbox/Kafka + Redis enforcement із періодичною звіркою; `QUOTA_EXCEEDED` у SDK.
- Functions в ізольованому runtime з concurrency/CPU/memory/time limits.

Детальні критерії — `tasks.md`, розділ 20.19.
