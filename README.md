# Distributed Systems Lab (`dev-bun`)

Локальна лабораторія розподілених систем на **TypeScript + Bun**, а не продовження legacy CLI.
Legacy-файли (`src/`, `prisma/`, `index.js`, старі `tests/`) залишені недоторканими на цій гілці й не входять до нової архітектури.

Увага: `dev-bun` — фактично окремий Bun-проєкт. Старі npm-команди legacy CLI з `main` тут не працюють; для legacy CLI використовуйте гілку `main`.

Домен: синтетична платіжна платформа. Жодних реальних грошей, клієнтів чи зовнішніх платіжних API.

## Що тут є

- **Elysia** HTTP API: accounts, wallets, transfers, ledger reads, analytics reads.
- **Drizzle + PostgreSQL**: транзакційне ядро, double-entry ledger, outbox, індекси й constraints.
- **Kafka (KRaft)**: події `account.created.v1`, `transfer.posted.v1`, `transfer.failed.v1`, retry та DLQ.
- **Redis**: cache-aside для wallet, rate limiting; дані disposable.
- **DynamoDB Local**: ідемпотентні аналітичні проєкції (event-level dedupe + daily wallet buckets).
- **SSE**: livetransaction stream із reconnect через `Last-Event-ID`, heartbeat і bounded queues.
- **Prometheus + Grafana**: метрики HTTP, outbox, Kafka lag, DynamoDB, stream connections.
- **k6**: smoke/baseline/stress/spike/soak та реальний `load:100k`.

## Передумови

- Bun 1.4+
- Docker Desktop / Docker Compose v2
- k6 **не потрібен локально** — wrapper запускає його в Docker через профіль `load`.

## Швидкий старт (Windows PowerShell)

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }

bun install
bun run infra:up
bun run db:migrate
bun run db:seed
```

Запустіть процеси у окремих терміналах:

```powershell
bun run api        # http://127.0.0.1:3000
bun run relay      # outbox -> Kafka, метрики :9465
bun run analytics  # Kafka -> DynamoDB, метрики :9466
bun run stream     # SSE :3004
```

Корисні URLs:

```text
API health:      http://127.0.0.1:3000/health
API readiness:   http://127.0.0.1:3000/ready
API metrics:     http://127.0.0.1:3000/metrics
SSE stream:      http://127.0.0.1:3004/stream
Prometheus:      http://127.0.0.1:9090
Grafana:         http://127.0.0.1:3001  (admin/admin у локальному .env.example)
```

Зупинка без видалення даних:

```powershell
bun run infra:down
```

## Основні ендпоінти

```text
POST /accounts                         створити synthetic account + wallet
GET  /accounts/:id
GET  /wallets/:id                      cache-aside через Redis
POST /transfers                        idempotency-key header обов'язковий
GET  /transfers/:id
GET  /transfers?status=posted&limit=20
GET  /ledger/transfers/:id
GET  /ledger/wallets/:id/entries
GET  /analytics/wallets/:id?day=YYYY-MM-DD
POST /load/setup                       детерміновані synthetic wallets для навантаження
```

Приклад transfers:

```powershell
$headers = @{
  'content-type' = 'application/json'
  'idempotency-key' = 'demo-transfer-1'
}
$body = @{
  sourceWalletId = '<wallet-id>'
  destinationWalletId = '<wallet-id>'
  amountMinor = '1250'
  currency = 'USD'
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/transfers -Headers $headers -Body $body
```

## Інваріанти

- Гроші зберігаються лише як integer minor units (`bigint`), never float.
- PostgreSQL — authoritative source of truth для accounts, transfers і ledger.
- Кожен успішний transfer створює debit + credit у одній транзакції.
- Баланс гаманця не може бути від'ємним (DB `CHECK`).
- Duplicate `idempotency-key` повертає той самий transfer і не створює записів ledger.
- Redis і DynamoDB ніколи не є джерелом істини для балансів.
- Kafka delivery — at-least-once; споживачі ідемпотентні. End-to-end exactly-once не декларується.

## Інтерактивний CLI (Bun)

CLI з `main` переписаний на TypeScript і адаптований під цей проєкт. Він є **HTTP-клієнтом**
лабораторного API й не створює власний PostgreSQL-пул. Допускаються тільки локальні адреси
(`LAB_API_URL`, за замовчуванням `http://127.0.0.1:3000`).

```powershell
bun run cli              # інтерактивний REPL
bun run cli help         # одноразова команда
bun run cli health
bun run cli ready
bun run cli setup '{\"wallets\":2,\"seed\":777,\"openingBalanceMinor\":\"1000000\"}'
bun run cli transfer '{\"sourceWalletId\":\"<id>\",\"destinationWalletId\":\"<id>\",\"amountMinor\":\"1250\",\"currency\":\"USD\"}'
bun run cli tx <transferId>
bun run cli posting <transferId>
```

У PowerShell подвійні лапки всередині JSON потрібно екранувати backslash, як у прикладах вище.

Команди підтримують аліаси (`pay`, `send`, `tx`, `txs`, `wal`, `ca` тощо), історію в
`~/.console-app-cli-history` (або `LAB_CLI_HISTORY_FILE`) і Tab-completion. Для transfers
клієнт сам генерує `idempotency-key` і `x-correlation-id`, якщо їх не передано в JSON.

## Команди

```powershell
bun run typecheck
bun run lint
bun run test                 # unit
bun run test:integration     # потребує запущеної інфраструктури + migrated DB

bun run load:smoke
bun run load:baseline
bun run load:stress
bun run load:spike
bun run load:soak
bun run load:stream          # SSE fan-out + cursor replay
bun run load:100k            # рівно 100,000 completed HTTP iterations
```

Wrapper `load:*` перевіряє, що ціль — локальний development endpoint, і відмовляється від будь-якого зовнішнього URL.
Звіти зберігаються в `artifacts/load/*.json`.

Детальніше:
- [`docs/architecture/system.md`](docs/architecture/system.md) · [`docs/architecture/data-model.md`](docs/architecture/data-model.md) · [`docs/architecture/load-testing.md`](docs/architecture/load-testing.md)
- [`docs/runbooks/local-development.md`](docs/runbooks/local-development.md) · [`docs/runbooks/incident-recovery.md`](docs/runbooks/incident-recovery.md)
- [`docs/adr/`](docs/adr/) — архітектурні рішення.
