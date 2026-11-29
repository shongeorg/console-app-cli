# FinFlow

FinFlow — навчальна SaaS-платформа для обліку фінансових операцій, побудована як **Moleculer-first pnpm monorepo** на гілці `dev-molecular`. Проєкт працює з локальними емуляторами та тестовими даними: тут немає реальних платіжних провайдерів, реальних клієнтів і реальних грошей.

PostgreSQL є джерелом істини. Redis використовується для внутрішнього Moleculer-транспорту, кешу, блокувань і лімітів. Kafka — окремий довговічний потік бізнес-подій, який наповнюється через транзакційний outbox.

> [`tasks.md`](./tasks.md) — цільова специфікація проєкту, а не твердження, що все вже production-hardened. Поточний README описує фактично наявний стан коду.

---

## 1. Огляд і архітектура

```text
 CLI / Vue 3 dashboard / browser
             |
          Nginx :8080
      /api  /socket.io  /  (SPA)
       |        |        |
       |        |        +--> web (Vue 3 + Vite)
       |        +-----------> realtime (Socket.IO via moleculer-io)
       |
 API Gateway :3000 (moleculer-web, /api/v1)
       |
 Moleculer ServiceBroker (Redis transporter)
       |
 +-----+------+------+------+------+------+------+------+------+------+------+------+
 | identity   | organization       | payments   | transactions | ledger | analytics |
 | api-keys   | audit              | outbox     | billing      | webhooks         |
 | integrations| notifications     | realtime   +--------------+------------------+
 +-----+------+------+------+------+------+------+------+------+------+------+------+
                         |
                  PostgreSQL (source of truth)
                         |
             Transactional outbox (rows in DB)
                         |
                  outbox service -> Kafka
                         |
        retry / DLQ / idempotent replay -> broker.emit() -> local consumers
```

### Ключові принципи

- **Backend побудований на Moleculer.js.** HTTP API — `moleculer-web`, WebSocket — `moleculer-io`. Паралельного HTTP-фреймворку поруч із Moleculer немає.
- Кожен backend-сервіс має власний `ServiceBroker`, actions, events і може запускатися окремим контейнером.
- Міжсервісна взаємодія — `broker.call()`, `broker.emit()`, `broker.broadcast()`.
- **Moleculer events і Kafka business events — різні речі.** Redis-транспорт не є бізнес-потоком подій.
- Гроші зберігаються як цілі числа в мінімальних одиницях валюти (`amountMinor`, `NUMERIC(24,0)`). Floating-point для грошей не використовується.
- Tenant isolation будується на membership у PostgreSQL. Клієнтський `organizationId` сам по собі **не є доказом доступу**: action викликає `requireTenant()` і перевіряє роль.
- Audit log append-only і санітизований; секрети та повні webhook-пayload не пишуться в логи.

---

## 2. Технологічний стек

| Шар | Технологія |
|---|---|
| Runtime | Node.js LTS 22+ |
| Package manager | pnpm 10 через Corepack |
| Мова | TypeScript |
| Мікросервіси | Moleculer.js 0.15 |
| HTTP Gateway | moleculer-web 0.11 |
| Realtime | moleculer-io 3.0 / Socket.IO |
| UI | Vue 3 + TypeScript + Vite (без React/Next) |
| ORM / міграції | Drizzle ORM + drizzle-kit |
| База даних | PostgreSQL 16 |
| Внутрішній транспорт | Redis 7 |
| Бізнес-події | Kafka 3.9.1 + kafkajs |
| Read model (опційно) | DynamoDB Local |
| Валідація | Zod 4 |
| Логи | Pino 10, JSON з redaction |
| Метрики | prom-client + Prometheus + Grafana |
| Tracing | OpenTelemetry (`OTEL_ENABLED=true`) |
| Тести | Vitest 5 |
| Лінтер / формат | Biome 2 |

---

## 3. Структура репозиторію

```text
apps/
  api-gateway/     HTTP API, unified envelope, error mapping, /api/v1 aliases
  cli/             інтерактивний TypeScript CLI, лише HTTP-клієнт
  web/             Vue 3 + TypeScript + Vite dashboard
  identity/        register/login, JWT, refresh rotation, MFA/TOTP, lockout
  organization/    організації, учасники, запрошення, ролі
  api-keys/        X-Api-Key, hash at rest, scopes, rate limit
  audit/           append-only audit log
  payments/        create/authorize/capture/cancel/refund, ідемпотентність, outbox
  outbox/          публікація pending-рядків у Kafka + ре-еміт локально
  transactions/    транзакції з payment.created, reversal
  ledger/          рахунки, проводки, balances, reconcile
  analytics/       overview, timeseries, breakdown, snapshots
  billing/         plans, subscriptions, usage, invoices
  webhooks/        endpoints, HMAC-SHA256, retry/backoff/DLQ
  notifications/   in-app + локальний email log
  integrations/    лише sandbox MockProvider
  realtime/        Socket.IO, JWT handshake, org rooms

packages/
  config/          валідація env, local-only URL guard
  contracts/       Zod-контракти, ApiEnvelope, error codes
  database/        Drizzle client, schema, migrations, seed
  logger/          Pino factory з redaction
  observability/   Prometheus registry, OpenTelemetry bootstrap
  shared/          ServiceBroker factory, auth/RBAC, гроші, помилки, audit
  testing/         допоміжні генератори для тестів

infrastructure/
  docker/          спільний service.Dockerfile + web.Dockerfile
  nginx/           reverse proxy для API, SPA та /socket.io
  postgres/ redis/ kafka/ dynamodb/  конфігурація/дані для локальних сервісів
  prometheus/ grafana/                scrape config, datasource, dashboard

tests/
  unit/            контракти, гроші, CLI, API-клієнт, gateway
  integration/     Moleculer broker, HTTP E2E, outbox replay
  helpers/         EnvelopeApiClient та генератори унікальних даних

tasks.md           цільова специфікація
```

Міграції PostgreSQL лежать у `packages/database/drizzle`:

| Міграція | Що додає |
|---|---|
| `0000` | базова схема: користувачі, організації, API keys, платіжний потік, ledger, outbox |
| `0001` | обмеження: `CHECK` для суми/сторони ledger, позитивної суми платежу тощо |
| `0002` | таблиці й колонки нових сервісів: refresh/auth tokens, invitations, billing, notifications, webhooks, integrations, analytics snapshots |

---

## 4. Локальний запуск

### Вимоги

- Node.js `>=22` (у репозиторії є `.nvmrc` = `24`)
- pnpm через Corepack (`corepack enable`)
- Docker Desktop / Docker Engine з Compose v2

### Підготовка

```powershell
corepack enable
# якщо .env ще немає: скопіюй .env.example -> .env. Існуючий .env не перезаписуй.
corepack pnpm install
```

### Інфраструктура й база

```powershell
corepack pnpm infra:up        # docker compose up -d --build
corepack pnpm db:migrate
corepack pnpm db:seed
corepack pnpm infra:status
```

`db:seed` створює демо-користувача `demo@finflow.local` / `local-demo-password`, організацію `finflow-demo`, три ledger-рахунки, тарифи й шаблони сповіщень.

### Порти

| Сервіс | Адреса |
|---|---|
| Nginx: API, SPA, `/socket.io` | `http://127.0.0.1:8080` |
| API Gateway напряму | `http://127.0.0.1:3000` |
| PostgreSQL | `127.0.0.1:5432` |
| Redis | `127.0.0.1:6379` |
| Kafka | `127.0.0.1:9092` |
| Kafka UI | `http://127.0.0.1:8081` |
| DynamoDB Local | `http://127.0.0.1:8000` |
| Prometheus | `http://127.0.0.1:9090` |
| Grafana | `http://127.0.0.1:3001` |

Корисні root-шляхи через Nginx: `GET /health`, `GET /ready`, `GET /metrics`, `GET /services`. SPA віддається контейнером `web`; WebSocket проксується через `/socket.io`.

### Розробка без Docker

```powershell
corepack pnpm dev            # усі apps/* паралельно
corepack pnpm dev:gateway    # тільки api-gateway
corepack pnpm web:dev        # тільки Vue dashboard
corepack pnpm web:build
```

### Root-скрипти

| Скрипт | Призначення |
|---|---|
| `dev`, `dev:gateway`, `web:dev`, `web:build` | локальна розробка |
| `build`, `typecheck`, `lint`, `format` | збірка та перевірки |
| `test`, `test:unit`, `test:integration` | Vitest |
| `db:generate`, `db:migrate`, `db:seed` | Drizzle та демо-дані |
| `infra:up`, `infra:down`, `infra:restart`, `infra:status`, `infra:logs` | Docker Compose |
| `cli`, `deploy:up`, `deploy:down` | CLI та повний/local deploy |

Усі скрипти викликають pnpm через `corepack pnpm`.

---

## 5. CLI

CLI працює **тільки через HTTP API** (`FINFLOW_CLI_API_URL`, за замовчуванням local host) і не відкриває власний PostgreSQL-пул. Після `register`/`login` access token зберігається локально у `.finflow-cli-session.json`.

```powershell
corepack pnpm cli health
corepack pnpm cli services
corepack pnpm cli register '{\"email\":\"demo@finflow.local\",\"password\":\"local-demo-password\",\"fullName\":\"Demo\"}'
corepack pnpm cli login '{\"email\":\"demo@finflow.local\",\"password\":\"local-demo-password\"}'
corepack pnpm cli orgs
corepack pnpm cli ledger-accounts <organizationId>
corepack pnpm cli payment '{\"organizationId\":\"...\",\"sourceAccountId\":\"...\",\"destinationAccountId\":\"...\",\"amountMinor\":\"1250\",\"currency\":\"USD\"}'
corepack pnpm cli payments <organizationId>
corepack pnpm cli transactions <organizationId>
corepack pnpm cli analytics
```

Без аргументів запускається REPL з підказками, історією та командами `help`, `history`, `exit`.

> У PowerShell подвійні лапки в JSON-аргументі потрібно екранувати backslash, як у прикладах вище.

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

Базовий префікс для бізнес-маршрутів: `/api/v1`. У gateway ввімкнено `autoAliases: false`, тому доступні лише явно описані нижче aliases з `apps/api-gateway/src/service.ts`.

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

### Системні маршрути

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/health` | `api-gateway.health` |
| GET | `/ready` | `api-gateway.ready` |
| GET | `/metrics` | `api-gateway.metrics` |
| GET | `/services` | `api-gateway.services` |

### Auth і користувачі

| Метод | Шлях | Moleculer action |
|---|---|---|
| POST | `/api/v1/auth/register` | `identity.register` |
| POST | `/api/v1/auth/login` | `identity.login` |
| POST | `/api/v1/auth/refresh` | `identity.refresh` |
| POST | `/api/v1/auth/logout` | `identity.logout` |
| POST | `/api/v1/auth/verify-email` | `identity.verifyEmail` |
| POST | `/api/v1/auth/password-reset/request` | `identity.requestPasswordReset` |
| POST | `/api/v1/auth/password-reset/confirm` | `identity.resetPassword` |
| POST | `/api/v1/auth/mfa/enable` | `identity.enableMfa` |
| POST | `/api/v1/auth/mfa/verify` | `identity.verifyMfa` |
| POST | `/api/v1/auth/mfa/disable` | `identity.disableMfa` |
| GET | `/api/v1/auth/me` | `identity.getProfile` |
| GET | `/api/v1/users/:id` | `identity.get` |

### Організації й доступ

| Метод | Шлях | Moleculer action |
|---|---|---|
| POST | `/api/v1/organizations` | `organization.create` |
| GET | `/api/v1/organizations` | `organization.list` |
| GET | `/api/v1/organizations/:id` | `organization.get` |
| PATCH | `/api/v1/organizations/:id` | `organization.update` |
| POST | `/api/v1/organizations/:organizationId/invitations` | `organization.invite` |
| GET | `/api/v1/organizations/:organizationId/invitations` | `organization.listInvitations` |
| POST | `/api/v1/invitations/accept` | `organization.acceptInvitation` |
| DELETE | `/api/v1/invitations/:id` | `organization.revokeInvitation` |
| GET | `/api/v1/organizations/:organizationId/members` | `organization.listMembers` |
| PATCH | `/api/v1/organizations/:organizationId/members/:userId` | `organization.updateMemberRole` |
| DELETE | `/api/v1/organizations/:organizationId/members/:userId` | `organization.removeMember` |

### Платежі

| Метод | Шлях | Moleculer action |
|---|---|---|
| POST | `/api/v1/payments` | `payments.create` |
| GET | `/api/v1/payments` | `payments.list` |
| GET | `/api/v1/payments/totals` | `payments.totals` |
| GET | `/api/v1/payments/:id` | `payments.get` |
| GET | `/api/v1/payments/:id/status` | `payments.getStatus` |
| POST | `/api/v1/payments/:paymentId/authorize` | `payments.authorize` |
| POST | `/api/v1/payments/:paymentId/capture` | `payments.capture` |
| POST | `/api/v1/payments/:paymentId/cancel` | `payments.cancel` |
| POST | `/api/v1/payments/:paymentId/refund` | `payments.refund` |

### Транзакції та Ledger

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/api/v1/transactions` | `transactions.list` |
| GET | `/api/v1/transactions/by-payment/:paymentId` | `transactions.getByPayment` |
| GET | `/api/v1/transactions/:id` | `transactions.get` |
| POST | `/api/v1/transactions/:transactionId/reverse` | `transactions.reverse` |
| POST | `/api/v1/ledger/accounts` | `ledger.createAccount` |
| GET | `/api/v1/ledger/accounts` | `ledger.listAccounts` |
| GET | `/api/v1/ledger/accounts/:id` | `ledger.getAccount` |
| GET | `/api/v1/ledger/entries` | `ledger.listEntries` |
| GET | `/api/v1/ledger/balances` | `ledger.balances` |
| GET | `/api/v1/ledger/reconcile/:transactionId` | `ledger.reconcile` |

### API keys і Audit

| Метод | Шлях | Moleculer action |
|---|---|---|
| POST | `/api/v1/api-keys` | `api-keys.create` |
| GET | `/api/v1/api-keys` | `api-keys.list` |
| GET | `/api/v1/api-keys/:id` | `api-keys.get` |
| DELETE | `/api/v1/api-keys/:id` | `api-keys.revoke` |
| POST | `/api/v1/api-keys/:id/rotate` | `api-keys.rotate` |
| GET | `/api/v1/audit` | `audit.list` |
| GET | `/api/v1/audit/:id` | `audit.get` |

### Інтеграції

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/api/v1/integrations` | `integrations.list` |
| POST | `/api/v1/integrations` | `integrations.create` |
| GET | `/api/v1/integrations/:id` | `integrations.get` |
| PUT | `/api/v1/integrations/:id/credentials` | `integrations.updateCredentials` |
| POST | `/api/v1/integrations/:id/test` | `integrations.testConnection` |
| POST | `/api/v1/integrations/:id/sync` | `integrations.sync` |
| DELETE | `/api/v1/integrations/:id` | `integrations.remove` |

### Webhooks

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/api/v1/webhooks/endpoints` | `webhooks.listEndpoints` |
| POST | `/api/v1/webhooks/endpoints` | `webhooks.createEndpoint` |
| PATCH | `/api/v1/webhooks/endpoints/:id` | `webhooks.updateEndpoint` |
| DELETE | `/api/v1/webhooks/endpoints/:id` | `webhooks.deleteEndpoint` |
| POST | `/api/v1/webhooks/endpoints/:id/test` | `webhooks.testEndpoint` |
| GET | `/api/v1/webhooks/deliveries` | `webhooks.listDeliveries` |
| POST | `/api/v1/webhooks/deliveries/:id/retry` | `webhooks.retryDelivery` |

### Сповіщення

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/api/v1/notifications` | `notifications.list` |
| POST | `/api/v1/notifications` | `notifications.create` |
| GET | `/api/v1/notifications/:id` | `notifications.get` |
| POST | `/api/v1/notifications/:id/read` | `notifications.markRead` |
| POST | `/api/v1/notifications/read-all` | `notifications.markAllRead` |
| GET | `/api/v1/notification-templates` | `notifications.listTemplates` |
| PUT | `/api/v1/notification-templates/:code` | `notifications.upsertTemplate` |

### Billing

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/api/v1/billing/plans` | `billing.listPlans` |
| GET | `/api/v1/billing/plans/:code` | `billing.getPlan` |
| POST | `/api/v1/billing/subscribe` | `billing.subscribe` |
| GET | `/api/v1/billing/subscription` | `billing.getSubscription` |
| PATCH | `/api/v1/billing/subscription` | `billing.changePlan` |
| POST | `/api/v1/billing/cancel` | `billing.cancelSubscription` |
| POST | `/api/v1/billing/usage` | `billing.recordUsage` |
| GET | `/api/v1/billing/usage` | `billing.getUsage` |
| GET | `/api/v1/billing/invoices` | `billing.listInvoices` |
| POST | `/api/v1/billing/renew` | `billing.renewDue` |

### Аналітика

| Метод | Шлях | Moleculer action |
|---|---|---|
| GET | `/api/v1/analytics/overview` | `analytics.overview` |
| GET | `/api/v1/analytics/timeseries` | `analytics.timeseries` |
| GET | `/api/v1/analytics/breakdown` | `analytics.breakdown` |
| GET | `/api/v1/analytics/snapshots` | `analytics.listSnapshots` |
| POST | `/api/v1/analytics/snapshots/refresh` | `analytics.refreshSnapshot` |

Realtime не має HTTP-alias у gateway: клієнт підключається до `ws://127.0.0.1:8080/socket.io`, передає JWT у handshake і може лише `subscribe` на кімнати організацій. Довільні Moleculer action-виклики з сокета заборонені.

---

## 7. Автентифікація, RBAC і безпека

- Доступ за JWT access token (`Authorization: Bearer ...`) або API key (`X-Api-Key: ...`).
- Refresh tokens обертаються (rotation), зберігаються тільки як hash, мають `expiresAt` і `replacedById`.
- Паролі хешуються через `scrypt` із сіллю. Передбачені MFA/TOTP, верифікація email, password reset блокування після 5 невдалих спроб на 15 хвилин.
- Ролі в межах організації: `viewer < developer < accountant < finance_manager < admin < owner`. Перевірка ролі відбувається через `requireTenant(ctx, organizationId, role)`.
- API keys зберігаються hash-ами, мають scopes, `rateLimit`, `lastUsedAt`, revocation/rotation. Ліміт рахується в Redis.
- Audit log пишеться через `recordAudit()` і є append-only; чутливі поля санітизуються.

---

## 8. Потік даних і подій

### Платіж → транзакція → ledger → аналітика

```text
1. POST /api/v1/payments
2. payments.create: Zod -> requireTenant(..., "finance_manager")
                    -> перевірка organization/account через broker.call()
3. PostgreSQL transaction:
     INSERT payments ON CONFLICT (organization_id, idempotency_key) DO NOTHING
     INSERT outbox(event_type = "payment.created")
4. Повтор з тим самим idempotencyKey повертає існуючий payment з replayed: true
   і повторно ставить payment.created у чергу outbox.
5. outbox service polls unpublished rows -> Kafka producer (idempotent)
6. outbox consumer ре-емітує подію локально: broker.emit("payment.created", payload)
7. transactions створює transaction.status = posted (unique по payment_id)
   і пише transaction.created в outbox.
8. ledger створює debit + credit рівної суми, перевіряє баланс ASSERT,
   пише ledger.entry.created / ledger.posted в outbox.
9. analytics, billing, webhooks, notifications, realtime споживають події
   через Moleculer events і оновлюють власні дані.
```

### Надійність

- Outbox має `attempts`, `lastError`, `publishedAt`. Після 9 невдалих спроб рядок іде в `KAFKA_TOPIC_DLQ`.
- Kafka producer ідемпотентний; ключ партиції — `organizationId` (або `transactionId` для ledger).
- Realtime додатково дедуплює події в Redis (або memory fallback) протягом 5 хвилин.
- Webhook-доставки зберігаються як рядки в PostgreSQL: HMAC-SHA256 підпис, backoff, `maxAttempts`, `deadLetteredAt`, ручний retry.
- Ledger-записи не змінюються напряму: реверсування відбувається новими проводками з протилежними сторонами.
- Баланси й `reconcile` рахуються з ledger entries; `reconcile` вимагає роль `accountant`.

---

## 9. Тестування

```powershell
corepack pnpm test:unit          # завжди увімкнені
corepack pnpm test:integration   # Moleculer broker + інтеграційні перевірки
corepack pnpm typecheck
corepack pnpm lint
```

Повний `corepack pnpm test` запускає Vitest для всіх тестів. HTTP E2E **чесно пропускається**, якщо не задано base URL. Щоб увімкнути:

```powershell
$env:FINFLOW_E2E_BASE_URL = "http://127.0.0.1:8080/api/v1"
corepack pnpm test
```

Перед E2E Docker-стек має бути піднятий, з міграціями й заповнений seed-даними. Тест використовує унікальні email/slug/idempotency key і не робить cleanup.

Outbox crash/recovery не можна чесно перевірити статичними тестами — для цього потрібен Docker: наприклад, зупинити `outbox`/`api-gateway`, залишити pending-рядок, підняти контейнери й перевірити, що побічні ефекти сталися рівно один раз. Тест `tests/integration/outbox-replay.test.ts` це явно документує; опційний `FINFLOW_E2E_OUTBOX_ADMIN_PATH` працює лише якщо деплой спеціально відкриває admin action (у gateway такого alias зараз немає).

---

## 10. Змінні середовища

Повний список — у `.env.example`, валідація — у `packages/config`. Існуючий `.env` не перезаписується автоматично.

| Змінна | Призначення | Дефолт |
|---|---|---|
| `NODE_ENV`, `LOG_LEVEL` | режим і рівень логів | `development`, `info` |
| `PORT` / `FINFLOW_API_PORT` | порт сервісу (gateway = 3000) | `3000` |
| `FINFLOW_API_URL` | базовий API URL для застосунків | `http://127.0.0.1:8080/api/v1` |
| `FINFLOW_CLI_API_URL` | API URL для CLI, тільки local host | `http://127.0.0.1:8080/api/v1` |
| `MOLECULER_TRANSPORTER` | внутрішній transporter | `redis://127.0.0.1:6379` |
| `MOLECULER_NAMESPACE` | простір імен broker | `finflow` |
| `DATABASE_URL` | PostgreSQL DSN | `postgres://finflow:finflow@127.0.0.1:5432/finflow` |
| `DATABASE_MAX_CONNECTIONS` | пул з'єднань | `10` |
| `POSTGRES_USER/PASSWORD/DB/PORT` | локальний PostgreSQL | `finflow` / `finflow` / `finflow` / `5432` |
| `REDIS_URL`, `REDIS_PORT` | Redis DSN і host-порт | `redis://127.0.0.1:6379`, `6379` |
| `KAFKA_BOOTSTRAP_SERVERS` | брокер бізнес-подій | `127.0.0.1:9092` |
| `KAFKA_TOPIC_PAYMENTS/TRANSACTIONS/LEDGER/NOTIFICATIONS/RETRY/DLQ` | теми | `finflow.*.v1` |
| `KAFKA_UI_PORT` | Kafka UI | `8081` |
| `OUTBOX_POLL_INTERVAL_MS`, `OUTBOX_BATCH_SIZE` | polling outbox | `1000`, `20` |
| `JWT_SECRET`, `JWT_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN` | сесія | local-only secret, `15m`, `7d` |
| `MFA_ISSUER` | issuer для TOTP | `FinFlow` |
| `SECRETS_ENCRYPTION_KEY` | ключ шифрування секретів | local-only key |
| `WEBHOOK_MAX_ATTEMPTS`, `WEBHOOK_TIMEOUT_MS`, `WEBHOOK_POLL_INTERVAL_MS` | relay | `8`, `5000`, `1000` |
| `NOTIFICATIONS_FROM` | локальний відправник | `no-reply@finflow.local` |
| `DYNAMODB_ENDPOINT`, `DYNAMODB_REGION` | DynamoDB Local | `http://127.0.0.1:8000`, `us-east-1` |
| `DYNAMODB_ACCESS_KEY_ID`, `DYNAMODB_SECRET_ACCESS_KEY` | local credentials | `local`, `local` |
| `ANALYTICS_PROJECTIONS_ENABLED` | opt-in DynamoDB projection | `false` |
| `OTEL_ENABLED`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME` | tracing | `false`, `http://127.0.0.1:4318`, `finflow` |
| `NGINX_PORT`, `PROMETHEUS_PORT`, `GRAFANA_PORT` | інфраструктурні порти | `8080`, `9090`, `3001` |
| `FINFLOW_CLI_HISTORY_FILE`, `FINFLOW_CLI_SESSION_FILE`, `FINFLOW_CLI_DEBUG` | CLI | `.finflow-cli-history`, `.finflow-cli-session.json`, `0` |
| `FINFLOW_E2E_BASE_URL` | увімкнення HTTP E2E | не задано → E2E пропускається |
| `FINFLOW_E2E_OUTBOX_ADMIN_PATH` | опційний admin-шлях для outbox replay | не задано |

---

## 11. Чесні обмеження

- Реального платіжного провайдера немає. Єдиний адаптер — `MockProvider` у sandbox-режимі; він не робить мережевих викликів і не рухає реальні гроші.
- `integrations.sync` повертає `synced: false` і `externalCallMade: false`. "Інтеграція" тут означає локальну конфігурацію та перевірку підпису, а не реальний API провайдера.
- Email не відправляється зовні: нотатки зберігаються в локальному structured log (`sent_local_log`) і в таблиці сповіщень. Зовнішнього email-провайдера немає.
- Webhooks надсилають підписані POST-и лише на явно налаштовані користувачем endpoint-и; секрет підпису не логиться.
- DynamoDB projection в analytics — opt-in (`ANALYTICS_PROJECTIONS_ENABLED=false` за замовчуванням). Якщо вона вимкнена або недоступна, читання перемикається на PostgreSQL.
- Crash/recovery outbox потрібно перевіряти вручну з Docker; статичні тести цього не доводять.
- Vue dashboard є HTTP-клієнтом API; realtime-сервіс існує окремо через `/socket.io`.
- Це навчальний стенд із локальними секретами за замовчуванням. Перед будь-яким не-local використанням потрібно замінити `JWT_SECRET`, `SECRETS_ENCRYPTION_KEY`, паролі й налаштувати справжню безпеку/моніторинг.

Детальні вимоги й цільовий стан — у [`tasks.md`](./tasks.md). Цей README фіксує поточну реалізацію, а не обіцянку production-hardened системи.
