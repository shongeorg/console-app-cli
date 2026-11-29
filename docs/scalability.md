# Scalability and operability

## ADR

> **Sync logіка живе в PostgreSQL, realtime лише інвалідує, Kafka лише розподіляє, клієнт лише оптимістично відображає.**

Масштабувати потрібно окремо gateway, realtime, outbox relay, functions та read-model. У них різні профілі навантаження, тому горизонтальне масштабування «всіх сервісів однаково» не працює.

## Database connections

Сервіси в Docker з'єднуються з PostgreSQL через `pgbouncer:6432` у режимі `transaction`. Це означає, що з'єднання перевикористовуються між транзакціями: `DATABASE_MAX_CONNECTIONS` на сервіс обмежує число клієнтських з'єднань, а `DATABASES_MAX_DB_CONNECTIONS` — число реальних backend-з'єднань. Міграції та seed виконуються напряму через `postgres:5432`, бо DDL не повинен залежати від пулера. Усі Moleculer-сервіси оголошують `depends_on: pgbouncer: service_healthy`.

## Outbox relay

`apps/outbox/src/service.ts` тепер працює з leases:

1. `claimPending()` у транзакції вибирає пакет через `FOR UPDATE SKIP LOCKED`.
2. Рядок отримує `status = claimed`, `locked_at`, `locked_by = <workerId>`; `workerId` унікальний для процесу.
3. Перед кожним `producer.send()` lease оновлюється. Після успіху — `sent`; при помилці — `pending` з `nextAttemptAt = now + backoff`.
4. Після `OUTBOX_MAX_ATTEMPTS` подія йде в DLQ, рядок стає `dead`.
5. Завислі leases (`locked_at < now - OUTBOX_LOCK_MS`) знову стають доступними.

Ключ партиціонування Kafka береться з `partitionKey` рядка, тому події одного tenant/project зберігають порядок. Topics створюються з `KAFKA_TOPIC_PARTITIONS` / `KAFKA_TOPIC_REPLICATION_FACTOR`; для локального single-broker стеку RF залишається 1. Вже існуючі topics явним `createPartitions()` доводяться до бажаного числа partition **до** приєднання consumer до групи.

Повторна видача події (наприклад, ідемпотентний replay платежу) скидає весь lease через `outboxRequeueValues`, тому старі рядки не можуть випадково залишитися заблокованими.

Доставка **at-least-once**: crash між `send()` і `markPublished()` може повторити подію. Споживачі зобов'язані бути ідемпотентними за `eventId`; фінансові сервіси вже дотримуються цього правила.

## Realtime

Кожен realtime-вузол:

- публікує подію в Redis channel `REALTIME_FANOUT_CHANNEL`;
- доставляє її локально собі;
- отримує події інших вузлів через власного pub/sub-підписника і віддає їх лише своїм сокетам у rooms `user:*` / `org:*`.

Це дає cross-node fanout без Socket.IO Redis adapter і без sticky sessions. Dedupe подій спільний для всіх вузлів (Redis SET NX), presence — ephemeral TTL-ключі, не джерело істини. WebSocket залишається каналом інвалідації: клієнт потім тягне delta через HTTP.

## Usage metering та quotas

Джерело істини — `usage_records` у PostgreSQL з унікальним `(organization_id, idempotency_key)`. Кожен новий запис у тій самій транзакції створює версіоновану подію `usage.recorded` у `outbox` і публікується в `KAFKA_TOPIC_BILLING`. Агрегація — детермінований `sum()` за періодом підписки.

Redis usage:

- Lua-скрипт atomic резервує `quantity` під `(organizationId, metric, idempotencyKey)`; повтор того самого ключа перезаписує резерв, а не подвоює його;
- `billing.checkLimit()` додає резерви до durable totals і повертає `projected`, `remaining`, `enforcement`;
- після durable insert резерв звільняється; якщо Redis недоступний, перевірка деградує до PostgreSQL totals;
- `billing.reconcileUsage()` періодично (за замовчуванням раз на 60 с) оновлює Redis-бази з PostgreSQL;
- `payments.create` викликає `billing.checkLimit` для метрики `payments` і повертає `QUOTA_EXCEEDED` (HTTP 429) до створення платежу.

Це payment-processing usage; BaaS document/sync/realtime metrics мають підключатися до того самого контракту, коли з'являться відповідні endpoints. Клієнтські лічильники ніколи не є доказом usage.

## Що ще потрібно до виробничого масштабу

- Read replica для Dashboard/Analytics/Usage (_не_ для Ledger) та контроль replica lag.
- Партиціонування `outbox`, `change_log`, `usage_records`, `audit_log` за tenant/project + month; TTL старих change log.
- Sync індекси `(project_id, revision, id)` та `(project_id, mutation_id) UNIQUE`.
- TTL/архівація `outbox` після доставки.
- Serverless functions в ізольованому runtime з concurrency/CPU/memory/time limits.
- Load test N WebSocket connections per node; multi-node fanout test (A → B).
- Outbox concurrency test: 3 репліки, 0 дублів, доставка після crash.
- Postgres failover/replica lag test та quota burst test.

Детальні критерії — `tasks.md`, розділ 20.19.
