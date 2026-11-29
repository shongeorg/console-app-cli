# FinFlow

FinFlow — навчальна SaaS-платформа для обробки фінансових операцій, побудована як **Moleculer-first** monorepo. Проєкт не працює з реальними грошима, клієнтами чи платіжними провайдерами.

Поточний стан гілки `dev-molecular`: **Phase 1 — Foundation** плюс тонкий вертикальний зріз `register → organization → payment → transaction → ledger entries → analytics`. Сервіси `api-keys`, `integrations`, `webhooks`, `realtime`, `billing` і `notifications` наразі є окремими Moleculer-сервісами з action `health`/`ready`; бізнес-функції Phase 2+ ще не заявлені як готові.

---

## 1. Архітектура

```text
CLI / Browser
     |
   Nginx :8080
     |
API Gateway (moleculer-web) :3000
     |
Moleculer ServiceBroker + Redis transporter
     |
+---+---------+----------+-----------+----------+-----------+
|   |         |          |           |          |           |
identity organization payments transactions ledger    analytics
  |         |          |           |          |           |
  +---------+----------+-----------+----------+-----------+
                        |
                  PostgreSQL (source of truth)
                        |
             Transactional outbox -> Kafka (roadmap)
```

### Ключові правила

- **Moleculer.js — фундамент backend.** HTTP API побудований на `moleculer-web`, WebSocket запланований через `moleculer-io`.
- Кожен backend-сервіс має власний `ServiceBroker`, actions, events, конфігурацію і може запускатися окремим контейнером.
- Міжсервісна взаємодія — `broker.call()`, `broker.emit()`, `broker.broadcast()`.
- Moleculer transporter (зараз Redis) **не є** бізнес-потоком Kafka.
- Kafka призначений для довготривалих бізнес-подій;лінійність публікації забезпечується через Transactional Outbox.
- PostgreSQL — джерело істини для фінансових даних.
- Redis використовується для transporter, кешу, блокувань і лімітів; не є джерелом фінансових даних.
- Гроші зберігаються як integer у мінімальних одиницях валюти (`amountMinor`, `NUMERIC(24,0)`). Floating-point для грошей заборонений.

---

## 2. Технологічний стек

| Шар | Технологія |
|---|---|
| Runtime | Node.js LTS 22+ |
| Package manager | pnpm через Corepack |
| Мова | TypeScript |
| Мікросервіси | Moleculer.js |
| HTTP Gateway | moleculer-web |
| WebSocket | moleculer-io (заготовка сервісу `realtime`) |
| ORM / міграції | Drizzle ORM + drizzle-kit |
| База даних | PostgreSQL 16 |
| Internal transport | Redis |
| Бізнес-events | Kafka (інфраструктура піднята, видавця ще немає) |
| Read models | DynamoDB Local (інфраструктура піднята) |
| Валідація | Zod |
| Логи | Pino, JSON |
| Метрики | prom-client + Prometheus + Grafana |
| Tracing | OpenTelemetry, вмикається через `OTEL_ENABLED=true` |
| Тести | Vitest |

---

## 3. Структура репозиторію

```text
apps/
  api-gateway/       HTTP API, unified envelope, error mapping
  cli/               інтерактивний TypeScript CLI
  identity/          реєстрація, логін, JWT, користувачі
  organization/      організації та membership
  api-keys/          заготовка сервісу
  payments/          ідемпотентні платежі + outbox
  transactions/      транзакції, обробка payment.created
  ledger/            рахунки, проводки, обробка transaction.created
  integrations/      заготовка сервісу
  webhooks/          заготовка сервісу
  realtime/          заготовка сервісу
  billing/           заготовка сервісу
  analytics/         зведені покажчики
  notifications/     заготовка сервісу

packages/
  config/            валідація env, local-only URL guard
  contracts/         Zod-контракти, ApiEnvelope, error codes
  database/          Drizzle client, schema, migrations, seed
  logger/            Pino factory з redaction
  observability/     Prometheus registry, OpenTelemetry bootstrap
  shared/            ServiceBroker factory, health actions, гроші, помилки
  testing/           допоміжні генератори для тестів

infrastructure/
  docker/            shared Dockerfile для сервісів
  nginx/             reverse proxy
  postgres/          призначення для майбутніх конфігів
  redis/             призначення для майбутніх конфігів
  kafka/             призначення для майбутніх конфігів
  dynamodb/          призначення для майбутніх конфігів
  prometheus/        scrape config
  grafana/           datasource + dashboard provisioning

tests/
  unit/              контракти, гроші, CLI, API-клієнт
  integration/       Moleculer broker

tasks.md             повна специфікація проєкту
```

---

## 4. Локальний запуск

### Вимоги

- Node.js `>=22` (`.nvmrc` = `24`)
- pnpm через Corepack: `corepack enable`
- Docker Desktop / Docker Engine з Compose v2

### Підготовка

```powershell
corepack enable
cp .env.example .env   # тільки якщо .env ще немає; існуючий .env не перезаписуй
corepack pnpm install
```

### Інфраструктура й база

```powershell
corepack pnpm infra:up
corepack pnpm db:migrate
corepack pnpm db:seed
corepack pnpm infra:status
```

Після `infra:up` доступні:

| Сервіс | URL |
|---|---|
| API через Nginx | `http://127.0.0.1:8080` |
| API Gateway напряму | `http://127.0.0.1:3000` |
| Health | `http://127.0.0.1:8080/health` |
| Metrics | `http://127.0.0.1:8080/metrics` |
| Prometheus | `http://127.0.0.1:9090` |
| Grafana | `http://127.0.0.1:3001` |
| Kafka UI | `http://127.0.0.1:8081` |
| PostgreSQL | `127.0.0.1:5432` |
| Redis | `127.0.0.1:6379` |
| DynamoDB Local | `http://127.0.0.1:8000` |

### Розробка без Docker

```powershell
corepack pnpm dev
```

Це запускає всі `apps/*` паралельно. Для окремого gateway:

```powershell
corepack pnpm dev:gateway
```

---

## 5. CLI

CLI збережений як заготовка з попередньої гілки, але переписаний під FinFlow і працює **через HTTP API**, не відкриває власний PostgreSQL-пул. Допускаються тільки локальні `FINFLOW_CLI_API_URL`.

```powershell
corepack pnpm cli health
corepack pnpm cli services
corepack pnpm cli register '{"email":"demo@finflow.local","password":"local-demo-password","fullName":"Demo"}'
corepack pnpm cli login '{"email":"demo@finflow.local","password":"local-demo-password"}'
corepack pnpm cli orgs
corepack pnpm cli ledger-accounts <organizationId>
corepack pnpm cli payment '{"organizationId":"...","sourceAccountId":"...","destinationAccountId":"...","amountMinor":"1250","currency":"USD"}'
corepack pnpm cli payments <organizationId>
corepack pnpm cli transactions <organizationId>
corepack pnpm cli analytics
```

Без аргументів запускається інтерактивний REPL з підказками, історією та командами `help`, `history`, `exit`.

### PowerShell та JSON

PowerShell може з'їдати подвійні лапки. Використовуй backslash-екранування:

```powershell
corepack pnpm cli payment '{\"organizationId\":\"...\",\"sourceAccountId\":\"...\",\"destinationAccountId\":\"...\",\"amountMinor\":\"1250\",\"currency\":\"USD\"}'
```

### Команди CLI

| Група | Команди |
|---|---|
| Система | `health`, `ready`, `services`, `metrics`, `help`, `history`, `exit` |
| Користувачі | `register`, `login`, `user` |
| Організації | `org`, `orgs` |
| Платежі | `payment`, `show-payment`, `payments` |
| Транзакції | `transaction`, `transactions` |
| Ledger | `ledger-account`, `ledger-accounts`, `entries` |
| Аналітика | `analytics` |

---

## 6. HTTP API

Базовий шлях: `/api/v1`.

### Формат відповіді

```json
{
  "success": true,
  "data": {},
  "meta": { "requestId": "request-id", "timestamp": "2026-11-29T12:00:00.000Z" }
}
```

Помилка:

```json
{
  "success": false,
  "error": { "code": "VALIDATION_ERROR", "message": "Invalid input" },
  "meta": { "requestId": "request-id", "timestamp": "2026-11-29T12:00:00.000Z" }
}
```

### Реалізовані маршрути

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/health` | `api-gateway.health` |
| GET | `/ready` | `api-gateway.ready` |
| GET | `/metrics` | `api-gateway.metrics` |
| GET | `/services` | `api-gateway.services` |
| POST | `/api/v1/auth/register` | `identity.register` |
| POST | `/api/v1/auth/login` | `identity.login` |
| GET | `/api/v1/users/:id` | `identity.get` |
| POST | `/api/v1/organizations` | `organization.create` |
| GET | `/api/v1/organizations` | `organization.list` |
| GET | `/api/v1/organizations/:id` | `organization.get` |
| POST | `/api/v1/payments` | `payments.create` |
| GET | `/api/v1/payments` | `payments.list` |
| GET | `/api/v1/payments/:id` | `payments.get` |
| GET | `/api/v1/transactions` | `transactions.list` |
| GET | `/api/v1/transactions/:id` | `transactions.get` |
| POST | `/api/v1/ledger/accounts` | `ledger.createAccount` |
| GET | `/api/v1/ledger/accounts` | `ledger.listAccounts` |
| GET | `/api/v1/ledger/accounts/:id` | `ledger.getAccount` |
| GET | `/api/v1/ledger/entries` | `ledger.listEntries` |
| GET | `/api/v1/analytics/overview` | `analytics.overview` |

Маршрути для integrations/webhooks/billing наразі повертають лише health-дані відповідних сервісів. Реальні інтеграції не імітуються.

---

## 7. Потік ідемпотентного платежу

1. CLI або клієнт надсилає `POST /api/v1/payments` з `organizationId`, рахунками, `amountMinor`, `currency` та опційним `idempotencyKey`.
2. `payments.create` валідує Zod-контракт і перевіряє належність рахунків організації.
3. У межах PostgreSQL-транзакції створюється payment і запис у `outbox`.
4. Унікальний індекс `(organization_id, idempotency_key)` гарантує, що повтор той самий key поверне існуючий payment з `replayed: true`.
5. Сервіс публікує Moleculer-подію `payment.created`.
6. `transactions` створює транзакцію з `status = posted` і публікує `transaction.created`.
7. `ledger` створює debit і credit на однакову суму та запис `ledger.entry.created` в outbox.
8. `analytics.overview` показує агреговані лічильники.

Kafka-видавець для outbox буде доданий у Phase 4. Зараз outbox є лише журналом, готовим до публікації.

---

## 8. Змінні середовища

Повний список — у `.env.example`. Найважливіші:

| Змінна | Призначення | Дефолт |
|---|---|---|
| `FINFLOW_API_URL` | Базовий API URL для застосунків | `http://127.0.0.1:8080/api/v1` |
| `FINFLOW_CLI_API_URL` | API URL для CLI, тільки local host | `http://127.0.0.1:8080/api/v1` |
| `MOLECULER_TRANSPORTER` | Внутрішній transporter | `redis://127.0.0.1:6379` |
| `DATABASE_URL` | PostgreSQL DSN | `postgres://finflow:finflow@127.0.0.1:5432/finflow` |
| `REDIS_URL` | Redis DSN | `redis://127.0.0.1:6379` |
| `KAFKA_BOOTSTRAP_SERVERS` | Бізнес-брокер Kafka | `127.0.0.1:9092` |
| `JWT_SECRET` | Секрет для локальних JWT | `local-only-secret-change-me` |
| `OTEL_ENABLED` | Увімкнення OpenTelemetry | `false` |

`.env` ніколи не комітиться. Існуючий `.env` не перезаписується автоматично.

---

## 9. Команди розробки

```powershell
corepack pnpm typecheck
corepack pnpm lint
corepack pnpm format
corepack pnpm test
corepack pnpm test:unit
corepack pnpm test:integration
corepack pnpm db:generate
corepack pnpm infra:up
corepack pnpm infra:down
corepack pnpm infra:logs
```

`db:generate` створює міграції Drizzle після зміни `packages/database/src/schema`.

---

## 10. Дорожня карта

| Phase | Стан | Що входить |
|---|---|---|
| 1. Foundation | Поточний | monorepo, Moleculer, gateway, Drizzle, Redis, Docker, health, тести |
| 2. Identity & Tenancy | Частково | JWT register/login присутні; RBAC, refresh rotation, MFA, API keys — далі |
| 3. Financial Core | Частково | payments, transactions, double-entry, idempotency; reversals і financial reports — далі |
| 4. Event Infrastructure | Підготовка | Kafka піднятий, outbox пишеться; publisher, retry, DLQ, consumers — далі |
| 5. Integrations | Заготовка | адаптери платіжних провайдерів |
| 6. Realtime | Заготовка | `moleculer-io` у залежностях |
| 7. SaaS & Analytics | Заготовка | billing, subscriptions, read models |
| 8. Observability | База | Pino, Prometheus, Grafana; OTel опційний |
| 9. Quality & Hardening | Далі | fault injection, security, load/stress/soak tests |

Детальні вимоги — у [`tasks.md`](./tasks.md).

---

## 11. Важливі межі реалізації

- Не додавати паралельний HTTP-фреймворк поруч із Moleculer.
- Не змінювати баланси напряму в Redis чи DynamoDB.
- Не видаляти й не змінювати вже проведені записи Ledger; реверсування робиться новими записами.
- Не називати річ реалізованою, якщо вона лише заготовкою сервісу або інфраструктурою без коду.
- Не змішувати Moleculer events і Kafka business events.
