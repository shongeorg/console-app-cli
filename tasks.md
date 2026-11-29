# FinFlow — Project Specification

## 1. Опис проєкту

**FinFlow** — багатокористувацька SaaS-платформа для обробки фінансових операцій, керування транзакціями, інтеграції зовнішніх платіжних систем, автоматизації фінансових процесів та моніторингу операцій у реальному часі.

Основна архітектура — мікросервісна, побудована навколо **Moleculer.js**.

Система повинна підтримувати:
- Multi-tenant архітектуру.
- Реєстрацію користувачів та організацій.
- Авторизацію та розмежування доступу.
- Управління API-ключами.
- Фінансові транзакції.
- Подвійний бухгалтерський запис (Double-entry bookkeeping).
- Платіжні інтеграції.
- Webhook-повідомлення.
- Асинхронну обробку подій через Kafka.
- WebSocket-повідомлення в реальному часі.
- SaaS-підписки та тарифні плани.
- Аудит усіх критичних операцій.
- Моніторинг, логування та трасування.
- Повноцінне автоматизоване тестування.

Проєкт повинен розроблятися як навчальна, але архітектурно наближена до production система.

---

# 2. Технологічний стек

## Backend

| Технологія | Призначення |
|---|---|
| Node.js LTS | Runtime |
| TypeScript | Основна мова |
| Moleculer.js | Мікросервісний фреймворк |
| moleculer-web | HTTP API Gateway |
| moleculer-io | WebSocket / Socket.IO інтеграція |
| Drizzle ORM | Робота з PostgreSQL |
| Zod | Валідація даних |
| Pino | Структуроване логування |
| OpenTelemetry | Distributed tracing |

**Ключове правило:** Moleculer.js є основою всієї backend-архітектури. Не створювати паралельну архітектуру на Express, Fastify, Elysia, Hono або інших HTTP-фреймворках.

Усі backend-сервіси повинні бути Moleculer Services.

## Інфраструктура

| Технологія | Призначення |
|---|---|
| PostgreSQL | Основна реляційна база даних |
| Kafka | Асинхронна передача бізнес-подій |
| Redis | Кешування, блокування, ліміти, тимчасові дані |
| DynamoDB | Масштабовані read-моделі та проєкції |
| Grafana | Візуалізація метрик |
| Prometheus | Збір метрик |
| Docker | Контейнеризація |
| Docker Compose | Локальне середовище |
| Nginx | Reverse proxy |

## Frontend

- TypeScript.
- vue або nuxt.
- Сучасний CSS.
- WebSocket-клієнт для real-time оновлень.

Frontend не повинен містити бізнес-логіку фінансових операцій.

---

# 3. Головний архітектурний принцип — Moleculer First

Moleculer є центральною основою backend-системи.

Кожен мікросервіс:
- Реалізується як Moleculer Service.
- Має власні actions.
- Має власні events.
- Має власні methods.
- Має власні settings.
- Має власний ServiceBroker у своєму процесі.
- Взаємодіє з іншими сервісами через механізми Moleculer.
- Може запускатися в окремому Docker-контейнері.
- Не повинен напряму викликати внутрішні функції іншого мікросервісу.

### 3.1. ServiceBroker

Для міжсервісної взаємодії використовувати:

- `broker.call()` — RPC-виклики.
- `broker.emit()` — публікація подій.
- `broker.broadcast()` — широкомовна публікація подій.
- Moleculer transporter — транспорт між брокерами.
- Moleculer registry — виявлення доступних сервісів.

Приклад структури сервісу:

```ts
import { Service, ServiceBroker } from "moleculer"

export default {
  name: "payments",

  actions: {
    async create(ctx) {
      return {
        status: "created"
      }
    },

    async find(ctx) {
      return []
    }
  },

  events: {
    "payments.created"(payload) {
      this.logger.info(payload)
    }
  },

  methods: {
    validatePayment(payload) {
      return Boolean(payload)
    }
  }
}
```

Приклад міжсервісного виклику:

```ts
const payment = await broker.call("payments.create", {
  amount: 100,
  currency: "USD"
})
```

### 3.2. Moleculer Transporter

Внутрішній транспорт Moleculer повинен відповідати за:
- Взаємодію між ServiceBroker.
- RPC-виклики.
- Внутрішні Moleculer events.
- Service discovery.
- Обмін повідомленнями між екземплярами сервісів.

Транспортер вибирається окремо від бізнес-архітектури Kafka.

Для локальної розробки можна використовувати TCP transporter. Для розподіленого середовища передбачити можливість Redis або Kafka transporter після перевірки сумісності та вимог до доставки повідомлень.

**Не плутати Moleculer transporter із бізнес-потоком Kafka.**

### 3.3. Kafka як бізнесова event-streaming система

Kafka використовується для довготривалої та надійної передачі бізнес-подій:

- `payment.created`
- `payment.completed`
- `payment.failed`
- `transaction.created`
- `transaction.reversed`
- `ledger.entry.created`
- `webhook.delivery.requested`
- `subscription.changed`
- `organization.created`

Kafka повинна підтримувати:
- Topic partitioning.
- Consumer groups.
- Retry.
- Dead Letter Queue.
- Повторне читання повідомлень.
- Версіонування схем подій.
- Idempotent consumers.
- Контроль offset.
- Моніторинг lag.

Для надійної публікації бізнес-подій використовувати Transactional Outbox Pattern.

---

# 4. Архітектура системи

```text
                     FRONTEND
                         |
                         v
                    NGINX
                         |
                         v
                MOLECULER API GATEWAY
                   moleculer-web
                         |
             +-----------+-----------+
             |                       |
             v                       v
       REST API                 WEBSOCKET
             |                  moleculer-io
             |                       |
             +-----------+-----------+
                         |
                  SERVICE BROKERS
                         |
    +--------------------+--------------------+
    |          |         |         |          |
    v          v         v         v          v
 Identity  Organization Payments Transactions Ledger
    |          |         |         |          |
    +----------+---------+---------+----------+
                         |
    +--------------------+--------------------+
    |                    |                    |
    v                    v                    v
 Integrations         Webhooks             Billing
    |                    |                    |
    +--------------------+--------------------+
                         |
                INFRASTRUCTURE
                         |
       +-----------------+------------------+
       |          |      |       |          |
       v          v      v       v          v
   PostgreSQL   Kafka  Redis  DynamoDB   Monitoring
                                          |
                                    Prometheus
                                          |
                                      Grafana
```

---

# 5. Мікросервіси

## 5.1. API Gateway Service

Технологія: `moleculer-web`.

Відповідає за:
- HTTP API.
- Маршрутизацію.
- Middleware.
- Authentication hooks.
- CORS.
- Rate limiting.
- Обробку помилок.
- Валідацію запитів.
- API versioning.
- Публічні та приватні endpoints.

Gateway не повинен містити бізнес-логіку фінансових операцій.

Він передає запити відповідним Moleculer Services через `broker.call()`.

## 5.2. Identity Service

Відповідає за ідентифікацію користувачів.

Функціональність:
- Реєстрація.
- Login.
- Logout.
- Password reset.
- Email verification.
- MFA.
- JWT.
- Refresh token rotation.
- Управління сесіями.
- Управління пристроями.
- Блокування облікових записів.

Actions:
- `identity.register`
- `identity.login`
- `identity.logout`
- `identity.refresh`
- `identity.verifyEmail`
- `identity.resetPassword`
- `identity.enableMfa`
- `identity.verifyMfa`
- `identity.getProfile`

## 5.3. Organization Service

Multi-tenant управління.

Функціональність:
- Створення організацій.
- Управління учасниками.
- Запрошення користувачів.
- Ролі.
- Permissions.
- Управління командами.
- Налаштування організації.
- Tenant isolation.

Ролі:
- Owner.
- Admin.
- Finance Manager.
- Accountant.
- Developer.
- Viewer.

Кожна бізнесова сутність повинна мати `tenantId`, якщо вона належить конкретній організації.

## 5.4. API Keys Service

Управління програмним доступом.

Функціональність:
- Генерація API-ключів.
- Відкликання ключів.
- Ротація.
- Permissions.
- Expiration.
- Rate limits.
- IP allowlist.
- Останнє використання.
- Audit trail.

Секретний ключ показувати користувачу тільки під час створення.

Зберігати хеш ключа, а не його відкритий текст.

## 5.5. Payments Service

Центральний сервіс платіжних операцій.

Функціональність:
- Створення платежів.
- Підтвердження.
- Відхилення.
- Скасування.
- Повернення коштів.
- Статуси.
- Перевірка валют.
- Idempotency.
- Платіжні провайдери.
- Обробка помилок.

Стани платежу:

```text
PENDING
PROCESSING
AUTHORIZED
COMPLETED
FAILED
CANCELLED
REFUNDED
PARTIALLY_REFUNDED
```

Actions:
- `payments.create`
- `payments.get`
- `payments.list`
- `payments.authorize`
- `payments.capture`
- `payments.cancel`
- `payments.refund`
- `payments.getStatus`

Кожен платіж повинен мати унікальний ID та idempotency key.

Повторний запит з тим самим ключем не повинен створювати повторну фінансову операцію.

На початковому етапі використовувати mock payment provider. Архітектура повинна дозволяти додавання реальних провайдерів через адаптери.

## 5.6. Transactions Service

Відповідає за фінансові транзакції.

Функціональність:
- Створення транзакцій.
- Отримання історії.
- Фільтрація.
- Пошук.
- Статуси.
- Скасування.
- Реверсування.
- Зв'язок із платежами.
- Ідемпотентна обробка.

Транзакції не можна фізично видаляти.

Для виправлення помилкових операцій використовувати reversal transactions.

## 5.7. Ledger Service

Фінансовий облік.

Використовувати принцип Double-entry bookkeeping.

Кожна фінансова операція повинна мати щонайменше два записи:
- Debit.
- Credit.

Сума Debit повинна дорівнювати сумі Credit у межах кожної операції.

Функціональність:
- Accounts.
- Ledger entries.
- Debit/Credit.
- Баланси.
- Реверсування записів.
- Audit trail.
- Фінансова звітність.

Заборонено безпосередньо змінювати або видаляти проведені записи Ledger.

Усі суми зберігати в точному форматі: integer у мінімальних одиницях валюти або PostgreSQL `NUMERIC`. Не використовувати JavaScript floating-point для фінансових обчислень.

## 5.8. Integrations Service

Управління зовнішніми інтеграціями.

Функціональність:
- Підключення платіжних провайдерів.
- Управління credentials.
- OAuth integrations.
- API adapters.
- Синхронізація.
- Перевірка доступності.
- Повторна авторизація.
- Логування помилок інтеграцій.

Використовувати Adapter Pattern.

Кожна інтеграція повинна реалізовувати єдиний контракт.

Приклад:

```ts
interface PaymentProvider {
  createPayment(payload: CreatePaymentInput): Promise<PaymentResult>
  getPayment(id: string): Promise<PaymentResult>
  refundPayment(id: string, amount?: number): Promise<PaymentResult>
  verifyWebhook(payload: unknown, signature: string): Promise<boolean>
}
```

## 5.9. Webhooks Service

Відповідає за вихідні та вхідні webhook-повідомлення.

Функціональність:
- Реєстрація webhook endpoints.
- Підписка на події.
- HMAC signatures.
- Retry.
- Exponential backoff.
- Delivery logs.
- HTTP status tracking.
- Dead Letter Queue.
- Повторна відправка вручну.
- Історія доставок.

Кожна доставка повинна мати унікальний ID.

Webhook payload повинен мати версію схеми.

## 5.10. Realtime Service

Технологія: Moleculer + `moleculer-io`.

Функціональність:
- WebSocket connections.
- Авторизація з'єднань.
- Прив'язка до користувача.
- Прив'язка до організації.
- Real-time payment status.
- Transaction updates.
- Notifications.
- Dashboard updates.

Приклад подій:

```text
payment.created
payment.completed
payment.failed
transaction.updated
balance.updated
notification.created
```

WebSocket не є джерелом істини. Якщо повідомлення втрачено, клієнт повинен отримати актуальний стан через REST API.

## 5.11. Billing Service

Управління SaaS-підписками.

Функціональність:
- Тарифні плани.
- Підписки.
- Оплата підписки.
- Періоди підписки.
- Trial.
- Ліміти.
- Usage tracking.
- Invoice.
- Subscription renewal.
- Cancellation.

Приклад тарифів:

| План | Можливості |
|---|---|
| Free | Базові функції |
| Starter | Обмежені транзакції та інтеграції |
| Pro | Розширені можливості |
| Business | Великі ліміти та команди |
| Enterprise | Індивідуальні умови |

## 5.12. Analytics Service

Відповідає за аналітику.

Функціональність:
- Обсяг платежів.
- Кількість транзакцій.
- Успішність платежів.
- Комісії.
- Дохід.
- Динаміка.
- Аналітика організацій.
- Часові графіки.
- Агреговані показники.

Для аналітичних read-моделей можна використовувати DynamoDB.

PostgreSQL залишається основним джерелом істини для фінансових даних.

## 5.13. Notifications Service

Відповідає за:
- Email notifications.
- Системні повідомлення.
- Повідомлення в Dashboard.
- Події безпеки.
- Повідомлення про платежі.
- Повідомлення про підписки.
- Шаблони.
- Черги відправлення.

---

# 6. Розподіл відповідальності між базами даних

## PostgreSQL

Основна база даних для критичних бізнесових даних.

Зберігає:
- Users.
- Organizations.
- Memberships.
- API keys metadata.
- Payments.
- Transactions.
- Ledger accounts.
- Ledger entries.
- Subscriptions.
- Integrations metadata.
- Webhook configurations.
- Audit records.

Використовувати Drizzle ORM.

Кожен сервіс повинен володіти власними таблицями та відповідальністю за свої дані.

Для першої версії дозволяється один PostgreSQL instance з окремими схемами для сервісів.

Не дозволяти сервісам напряму читати або змінювати таблиці інших сервісів. Міжсервісна взаємодія здійснюється через Moleculer actions або спеціально визначені інтеграційні механізми.

## Redis

Використовувати для:
- Caching.
- Rate limiting.
- Temporary tokens.
- Distributed locks.
- Session-related temporary data.
- Short-lived idempotency data.
- Real-time coordination.
- Cache invalidation.

Redis не є основним джерелом фінансових даних.

## Kafka

Використовувати для:
- Domain events.
- Асинхронних процесів.
- Event-driven integrations.
- Transactional Outbox delivery.
- Consumer groups.
- Retry topics.
- Dead Letter Queue.
- Event replay.

## DynamoDB

Використовувати для:
- Read projections.
- Масштабованих аналітичних представлень.
- Денормалізованих представлень.
- Історичних агрегатів.
- Окремих високонавантажених read-моделей.

Не використовувати DynamoDB як альтернативу PostgreSQL для критичного фінансового Ledger.

---

# 7. Фінансова цілісність

Цей розділ є обов'язковим.

Фінансові операції повинні відповідати таким правилам:

1. Жодних операцій з грошима через JavaScript `number` без контрольованого перетворення.
2. Кожна операція має унікальний ідентифікатор.
3. Кожна операція підтримує idempotency.
4. Кожна проведена операція має відповідні Ledger entries.
5. Debit завжди дорівнює Credit.
6. Проведені Ledger entries незмінні.
7. Виправлення здійснюється reversal transaction.
8. Усі критичні операції мають audit trail.
9. Критичні зміни повинні виконуватися в PostgreSQL transactions.
10. Не можна покладатися на eventual consistency для перевірки фінансового балансу.

### Transactional Outbox Pattern

Публікація бізнес-подій повинна бути узгоджена з транзакцією PostgreSQL.

Алгоритм:

1. Почати PostgreSQL transaction.
2. Створити бізнес-запис.
3. Створити відповідний Ledger запис, якщо він потрібен.
4. Записати event у Outbox.
5. Commit.
6. Окремий publisher читає Outbox.
7. Публікує повідомлення в Kafka.
8. Позначає подію як відправлену.

Consumer повинен бути ідемпотентним.

### Saga Pattern

Для розподілених процесів використовувати Saga.

Приклад платіжного процесу:

```text
Create Payment
      |
      v
Validate Payment
      |
      v
Authorize Payment
      |
      v
Create Ledger Entries
      |
      v
Confirm Payment
      |
      v
Publish Payment Completed
```

Якщо процес завершується помилкою, виконувати відповідні compensating actions.

Не використовувати розподілену транзакцію як стандартний механізм між усіма сервісами.

---

# 8. Безпека та криптографія

Безпека повинна бути закладена на рівні архітектури.

## Password security

Використовувати:
- Argon2id.
- Унікальний salt.
- Захист від brute force.
- Rate limiting.
- Password policy.
- Перевірку слабких паролів.

Заборонено зберігати паролі у відкритому вигляді.

## Authentication

Використовувати:
- Короткоживучі access JWT.
- Refresh token rotation.
- Refresh token revocation.
- MFA.
- Session management.
- Device tracking.

Refresh tokens зберігати у вигляді хешів.

## Encryption

Використовувати:
- AES-256-GCM для шифрування інтеграційних секретів.
- HMAC-SHA256 для підпису webhook-повідомлень.
- TLS для мережевої взаємодії.
- Cryptographically secure random generator для токенів.

Для шифрування секретів передбачити key rotation та версіонування ключів.

## Authorization

Використовувати RBAC та перевірку tenant isolation.

Кожна дія повинна перевіряти:
- Ідентифікатор користувача.
- Активну організацію.
- Роль.
- Permissions.
- Належність ресурсу до tenant.
- Дозвіл на конкретну операцію.

Не довіряти `tenantId`, отриманому від клієнта, без перевірки доступу.

## Audit Log

Логувати:
- Login attempts.
- Password changes.
- MFA changes.
- API key creation/revocation.
- Payment creation.
- Payment cancellation.
- Refunds.
- Ledger operations.
- Organization changes.
- Role changes.
- Integration changes.

Не записувати в логи:
- Паролі.
- Access tokens.
- Refresh tokens.
- API secrets.
- Повні платіжні реквізити.
- Ключі шифрування.

---

# 9. Надійність та масштабування

Обов'язково реалізувати:

- Service discovery.
- Load balancing.
- Request timeout.
- Retry policy.
- Circuit breaker.
- Bulkhead.
- Graceful shutdown.
- Health checks.
- Idempotent consumers.
- Dead Letter Queue.
- Exponential backoff.
- Distributed locking.
- Database connection pooling.
- Backpressure.
- Graceful degradation.

Використовувати вбудовані можливості Moleculer там, де вони відповідають завданню.

Не дублювати механізми Moleculer сторонніми бібліотеками без конкретної причини.

---

# 10. Моніторинг та спостережуваність

## Prometheus

Збирати:
- Request count.
- Request duration.
- Error rate.
- Service availability.
- Active connections.
- Kafka consumer lag.
- Database pool usage.
- Redis metrics.
- Queue processing time.
- Payment processing duration.

Використовувати Moleculer metrics та Prometheus exporter.

## Grafana

Створити dashboards:
- System Overview.
- Moleculer Services.
- API Gateway.
- Kafka.
- PostgreSQL.
- Redis.
- Payment Processing.
- WebSocket.
- Errors and Latency.

## Distributed tracing

Використовувати OpenTelemetry.

Кожен запит повинен мати trace context, який передається між сервісами.

Можливість відстежити повний процес:

```text
API Request
  -> API Gateway
  -> Payments Service
  -> Transactions Service
  -> Ledger Service
  -> Kafka
  -> Notifications Service
```

## Logging

Використовувати Pino.

Формат логів — JSON.

Кожен лог повинен містити доступні контекстні поля:
- timestamp.
- level.
- service.
- traceId.
- requestId.
- tenantId.
- userId.

Не записувати чутливі дані.

---

# 11. Тестування

Тестування є обов'язковою частиною розробки.

## Unit Tests

Перевіряти:
- Бізнес-логіку.
- Валідацію.
- Розрахунки.
- Permissions.
- Idempotency.
- Financial calculations.
- Adapter logic.
- Domain events.

Інструмент: Vitest.

## Integration Tests

Перевіряти:
- PostgreSQL.
- Redis.
- Kafka.
- DynamoDB.
- Drizzle repositories.
- Moleculer actions.
- Moleculer transporter.
- Зовнішні адаптери.

Використовувати реальні тестові інстанси інфраструктури через Docker.

## Contract Tests

Перевіряти:
- Контракти між мікросервісами.
- Action schemas.
- Event payload schemas.
- API responses.
- Webhook schemas.
- Version compatibility.

Використовувати Zod для контрактів і валідації payload.

## E2E Tests

Перевіряти повні користувацькі сценарії:

1. Реєстрація.
2. Створення організації.
3. Запрошення учасника.
4. Створення API key.
5. Створення платежу.
6. Обробка транзакції.
7. Створення Ledger entries.
8. Отримання повідомлення через WebSocket.
9. Отримання webhook.
10. Перегляд аналітики.

Інструменти: Playwright для frontend та API E2E.

## Load Tests

Перевіряти систему під очікуваним навантаженням.

Інструмент: k6.

Метрики:
- Requests per second.
- p50 latency.
- p95 latency.
- p99 latency.
- Error rate.
- Resource consumption.

## Stress Tests

Поступово збільшувати навантаження до моменту деградації.

Перевіряти:
- Поведінку API Gateway.
- Moleculer load balancing.
- Database pool.
- Kafka consumers.
- Redis.
- WebSocket connections.

## Spike Tests

Різко збільшувати навантаження для перевірки поведінки системи під короткочасними піками.

## Soak Tests

Тривале навантаження для виявлення:
- Memory leaks.
- Resource leaks.
- Connection leaks.
- Поступового падіння продуктивності.

## Concurrency Tests

Перевіряти:
- Одночасні платежі.
- Повторні запити.
- Гонки за баланс.
- Конкурентне списання коштів.
- Distributed locks.
- Idempotency.
- Ledger consistency.

Особливо важливо перевірити, що паралельні операції не створюють некоректний баланс.

## Fault Injection Tests

Імітувати:
- Недоступність PostgreSQL.
- Недоступність Redis.
- Недоступність Kafka.
- Втрату зв'язку між сервісами.
- Повільні відповіді.
- Timeout.
- Повторну доставку повідомлень.
- Падіння consumer.
- Рестарт мікросервісу.

Перевіряти відновлення та відсутність втрати фінансових даних.

## Security Tests

Перевіряти:
- SQL injection.
- XSS.
- CSRF.
- Broken access control.
- IDOR.
- JWT vulnerabilities.
- Brute force.
- Rate limiting.
- Tenant isolation.
- Webhook signature verification.
- Replay attacks.
- Secret leakage.
- Dependency vulnerabilities.

Інструменти:
- OWASP ZAP.
- npm audit.
- SAST.
- Dependency scanning.

## Regression Tests

Після кожної зміни перевіряти, що раніше реалізована функціональність продовжує працювати.

## Acceptance Tests

Перевіряти відповідність функціональності вимогам проєкту.

## Property-based Tests

Використовувати fast-check для перевірки інваріантів:
- Сума Debit дорівнює Credit.
- Сума транзакції не змінюється після проведення.
- Повторний idempotency key не створює дубль.
- Reversal компенсує початкову операцію.
- Баланс не порушує визначені обмеження.

---

# 12. Структура репозиторію

Використовувати monorepo.

Рекомендований менеджер пакетів: pnpm.

```text
finflow/
│
├── apps/
│   ├── frontend/
│   ├── api-gateway/
│   ├── identity/
│   ├── organization/
│   ├── api-keys/
│   ├── payments/
│   ├── transactions/
│   ├── ledger/
│   ├── integrations/
│   ├── webhooks/
│   ├── realtime/
│   ├── billing/
│   ├── analytics/
│   └── notifications/
│
├── packages/
│   ├── contracts/
│   ├── schemas/
│   ├── database/
│   ├── shared/
│   ├── crypto/
│   ├── logger/
│   ├── observability/
│   ├── testing/
│   └── config/
│
├── infrastructure/
│   ├── docker/
│   ├── kafka/
│   ├── postgres/
│   ├── redis/
│   ├── dynamodb/
│   ├── prometheus/
│   ├── grafana/
│   └── nginx/
│
├── docs/
│   ├── architecture/
│   ├── api/
│   ├── events/
│   ├── security/
│   └── testing/
│
├── scripts/
├── docker-compose.yml
├── pnpm-workspace.yaml
├── package.json
├── tsconfig.json
└── README.md
```

Кожен сервіс повинен мати внутрішню структуру:

```text
payments/
├── src/
│   ├── actions/
│   ├── events/
│   ├── methods/
│   ├── models/
│   ├── repositories/
│   ├── services/
│   ├── validators/
│   ├── types/
│   └── index.ts
├── tests/
├── package.json
└── tsconfig.json
```

Не створювати монолітний файл з усіма actions.

Не змішувати HTTP routing, бізнес-логіку, database repositories та інтеграційні адаптери.

---

# 13. Docker та локальне середовище

Весь проєкт повинен запускатися через Docker Compose.

Інфраструктура:
- PostgreSQL.
- Redis.
- Kafka.
- Kafka UI.
- DynamoDB Local.
- Prometheus.
- Grafana.
- Nginx.

Backend-сервіси повинні запускатися окремими контейнерами.

Frontend може запускатися окремо.

Передбачити:
- Health checks.
- Container dependencies.
- Persistent volumes.
- Restart policies.
- Окремі мережі.
- Resource limits.
- Логи контейнерів.

Для Kafka обрати стабільну конфігурацію з підтримкою consumer groups та persistence.

Локальна інфраструктура повинна бути відтворюваною після повного перезапуску.

---

# 14. API Design

Використовувати REST API з версіонуванням.

Базовий шлях:

```text
/api/v1/
```

Приклади:

```text
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/refresh

GET    /api/v1/organizations
POST   /api/v1/organizations

GET    /api/v1/payments
POST   /api/v1/payments
GET    /api/v1/payments/:id
POST   /api/v1/payments/:id/refund

GET    /api/v1/transactions
GET    /api/v1/transactions/:id

GET    /api/v1/ledger/accounts
GET    /api/v1/ledger/entries

GET    /api/v1/integrations
POST   /api/v1/integrations

GET    /api/v1/webhooks
POST   /api/v1/webhooks

GET    /api/v1/billing/subscription
GET    /api/v1/analytics/overview
```

Відповіді повинні мати єдиний формат.

Приклад успішної відповіді:

```json
{
  "success": true,
  "data": {},
  "meta": {
    "requestId": "request-id"
  }
}
```

Приклад помилки:

```json
{
  "success": false,
  "error": {
    "code": "PAYMENT_NOT_FOUND",
    "message": "Payment not found"
  },
  "meta": {
    "requestId": "request-id"
  }
}
```

Передбачити:
- Pagination.
- Sorting.
- Filtering.
- Search.
- Consistent error codes.
- OpenAPI documentation.

---

# 15. Архітектурні патерни

Використовувати там, де вони мають реальну користь:

| Pattern | Застосування |
|---|---|
| Microservices | Незалежні бізнес-сервіси |
| API Gateway | Централізований HTTP доступ |
| Event-driven architecture | Асинхронні бізнес-процеси |
| CQRS | Розділення read/write моделей |
| Saga | Розподілені бізнес-процеси |
| Transactional Outbox | Надійна публікація подій |
| Repository | Доступ до даних |
| Adapter | Зовнішні інтеграції |
| Strategy | Вибір платіжного провайдера |
| Factory | Створення адаптерів |
| Circuit Breaker | Захист від недоступних сервісів |
| Bulkhead | Ізоляція ресурсів |
| Retry with Backoff | Повторні спроби |
| Idempotency | Захист від повторних операцій |
| Dead Letter Queue | Проблемні повідомлення |

Не впроваджувати патерни заради патернів. Кожне архітектурне рішення повинно мати обґрунтування.

---

# 16. Правила розробки

1. Увесь backend пишеться на TypeScript.
2. Усі backend-сервіси працюють через Moleculer.js.
3. Не використовувати інші backend microservice frameworks.
4. HTTP API реалізувати через `moleculer-web`.
5. WebSocket реалізувати через Moleculer-compatible інтеграцію.
6. Міжсервісний RPC виконувати через `broker.call()`.
7. Внутрішні Moleculer events та бізнес-події Kafka не змішувати.
8. Не допускати прямого доступу одного сервісу до таблиць іншого.
9. Усі зовнішні дані валідувати.
10. Для схем використовувати Zod.
11. Для SQL використовувати Drizzle ORM.
12. Для фінансових обчислень використовувати точні числові представлення.
13. Усі критичні операції повинні бути ідемпотентними.
14. Усі фінансові операції повинні мати audit trail.
15. Не зберігати чутливі дані у відкритому вигляді.
16. Не використовувати `any` без обґрунтованої необхідності.
17. Не дублювати типи та контракти між сервісами.
18. Спільні контракти розміщувати в `packages/contracts`.
19. Бізнес-логіку не розміщувати у Gateway.
20. Кожен сервіс повинен мати тести.
21. Кожен новий endpoint повинен мати документацію.
22. Кожна бізнес-подія повинна мати версіоновану схему.
23. Не створювати зайву абстракцію.
24. Не залишати TODO замість реалізації заявленої функціональності.
25. Не імітувати готову інтеграцію, якщо вона фактично не реалізована.

---

# 17. Етапи реалізації

## Phase 1 — Foundation

- Створення monorepo.
- Налаштування TypeScript.
- Налаштування Moleculer.
- ServiceBroker.
- API Gateway.
- PostgreSQL.
- Drizzle ORM.
- Redis.
- Docker Compose.
- Базове логування.
- Health checks.
- Перші unit та integration tests.

Результат: працююча мікросервісна основа.

## Phase 2 — Identity & Tenancy

- Identity Service.
- Organization Service.
- RBAC.
- JWT.
- Refresh token rotation.
- MFA.
- API Keys.
- Tenant isolation.
- Audit Log.

Результат: повноцінна система користувачів та організацій.

## Phase 3 — Financial Core

- Payments Service.
- Transactions Service.
- Ledger Service.
- Double-entry bookkeeping.
- Idempotency.
- Reversal operations.
- Transactional Outbox.
- Financial invariants.
- Тести конкурентних операцій.

Результат: робоче фінансове ядро.

## Phase 4 — Event Infrastructure

- Kafka.
- Topics.
- Producers.
- Consumers.
- Consumer groups.
- Retry.
- DLQ.
- Event schemas.
- Event versioning.
- Monitoring consumer lag.

Результат: повноцінна event-driven взаємодія.

## Phase 5 — Integrations

- Integrations Service.
- Mock payment provider.
- Adapter architecture.
- Webhooks.
- HMAC.
- Retry.
- Delivery logs.

Результат: можливість підключати зовнішні системи.

## Phase 6 — Realtime

- Realtime Service.
- WebSocket.
- Authentication.
- Organization channels.
- Payment updates.
- Transaction updates.
- Notifications.

Результат: real-time інтерфейс.

## Phase 7 — SaaS & Analytics

- Billing.
- Subscription plans.
- Usage tracking.
- DynamoDB projections.
- Analytics.
- Dashboard.

Результат: SaaS-функціональність.

## Phase 8 — Observability

- Prometheus.
- Grafana.
- OpenTelemetry.
- Distributed tracing.
- Metrics.
- Dashboards.
- Alerts.

Результат: повна спостережуваність системи.

## Phase 9 — Quality & Hardening

- Повне тестування.
- Load testing.
- Stress testing.
- Security testing.
- Fault injection.
- Concurrency testing.
- Performance optimization.
- Documentation.
- Deployment preparation.

Результат: завершена навчальна система з перевіреною архітектурою.

---

# 18. Критерії готовності

Проєкт не вважається завершеним, поки:

- Усі backend-сервіси є Moleculer Services.
- Кожен сервіс запускається окремо.
- Moleculer service discovery працює.
- API Gateway маршрутизує запити.
- Міжсервісні виклики працюють.
- Kafka обробляє бізнес-події.
- PostgreSQL зберігає фінансові дані.
- Redis виконує свої інфраструктурні функції.
- DynamoDB отримує read projections.
- Ledger забезпечує Double-entry bookkeeping.
- Idempotency захищає від повторних операцій.
- Transactional Outbox працює.
- WebSocket передає real-time оновлення.
- Webhook delivery має retry та DLQ.
- Authentication та RBAC працюють.
- Tenant isolation перевірена тестами.
- Критичні операції мають audit trail.
- Prometheus збирає метрики.
- Grafana відображає dashboards.
- OpenTelemetry дозволяє відстежувати міжсервісні запити.
- Docker Compose запускає всю локальну інфраструктуру.
- Unit, Integration, Contract та E2E tests проходять.
- Load, Stress та Security testing виконані.
- Документація відповідає фактичній реалізації.

---

# 19. Головна інструкція AI-агенту

Ти розробляєш FinFlow — навчальну SaaS-платформу фінансової обробки на базі Moleculer.js.

Твоя головна задача — не просто створити набір CRUD-сервісів, а побудувати цілісну мікросервісну систему з правильною відповідальністю компонентів, узгодженістю фінансових даних, асинхронною взаємодією та спостережуваністю.

**Moleculer.js — фундамент backend.**

Не замінюй його іншим фреймворком. Не створюй паралельну backend-архітектуру. Не перенось бізнес-логіку у frontend або API Gateway.

Працюй поетапно:
1. Спочатку сформуй архітектурний фундамент.
2. Потім реалізуй базову інфраструктуру.
3. Далі створюй мікросервіси.
4. Після кожного етапу запускай відповідні тести.
5. Не переходь до наступного етапу, якщо попередній не працює.
6. Не створюй фіктивні реалізації для позначення етапу як завершеного.
7. Підтримуй документацію в актуальному стані.
8. Фіксуй архітектурні рішення в ADR.
9. Перевіряй сумісність бібліотек до їх інтеграції.
10. Обирай стабільні версії залежностей.

Якщо архітектурне рішення суперечить фінансовій цілісності, безпеці або принципам Moleculer, пріоритет мають цілісність даних, безпека та коректна мікросервісна архітектура.

**Кінцева мета:** повноцінна Moleculer-first SaaS-платформа, в якій кожен компонент має чітку відповідальність, кожна фінансова операція відтворювана та перевіряється, а система здатна масштабуватися горизонтально.
---

# 20. FinFlow Platform — Local-First Backend as a Service

## 20.1. Стратегічне розширення продукту

FinFlow розвивається не лише як фінансова SaaS-платформа, а як **Local-First Backend as a Service (BaaS)** для розробників.

Цільова концепція поєднує:
- Stripe-подібну платіжну інфраструктуру.
- Firebase-подібні Auth, Realtime та SDK.
- Supabase-подібний developer experience.
- Local-First зберігання та синхронізацію даних.
- Self-hosted deployment для команд, яким потрібен контроль над інфраструктурою.

Платежі залишаються окремим доменним модулем платформи. Не перетворювати всю систему на фінансовий моноліт і не змішувати фінансові гарантії з правилами синхронізації звичайних документів.

Це цільова архітектура та roadmap. Не вважати функціональність реалізованою лише тому, що вона описана в цьому документі.

## 20.2. Продуктові модулі платформи

| Модуль | Призначення |
|---|---|
| Projects | Проєкти, середовища, налаштування |
| Identity | Auth, sessions, MFA, OAuth |
| Database | Collections, documents, queries |
| Local-First Sync | Локальні зміни, черга мутацій, реплікація |
| Realtime | WebSocket, subscriptions, presence |
| Storage | Файли та об'єктне сховище |
| Functions | Server-side functions, triggers, jobs |
| Events | Domain events, routing, delivery |
| Payments | Payment intents, transactions, refunds |
| Billing | Плани, підписки, usage metering |
| API Keys | Public та secret keys, scopes, rotation |
| Dashboard | Developer console, logs, metrics, usage |

Кожен модуль повинен мати чіткі контракти, межі відповідальності та окремі тести. Не створювати окремий мікросервіс для кожної дрібної функції без потреби.

## 20.3. Developer Experience та SDK

Платформа повинна надавати офіційний TypeScript SDK для браузера та Node.js.

Цільовий API SDK:

    const client = new FinFlow({
      projectId: "project_123",
      apiKey: "public_key"
    })

    await client.auth.signIn({
      email: "user@example.com",
      password: "password"
    })

    const tasks = client.database.collection("tasks")

    await tasks.add({
      title: "Build SaaS",
      completed: false
    })

    const unsubscribe = tasks.subscribe((documents) => {
      console.log(documents)
    })

    await tasks.update("task_123", {
      completed: true
    })

Це цільовий API-контракт, а не вимога копіювати приклад буквально. Остаточний контракт повинен бути типобезпечним, документованим та стабільним між версіями SDK.

SDK повинен підтримувати:
- Ініціалізацію проєкту та середовища.
- Authentication та session management.
- Database collections/documents.
- Realtime subscriptions.
- Local persistence.
- Offline mutation queue.
- Sync status та помилки синхронізації.
- Storage upload/download.
- Виклики server-side functions.
- Платіжні API з серверним контролем доступу.
- Автоматичне перепідключення.
- Скасування subscriptions та очищення ресурсів.
- Типізовані помилки та retry policy.

Secret API keys ніколи не повинні використовуватися у браузері. Client SDK працює лише з public/anonymous credentials та користувацькою сесією. Привілейовані операції виконуються на сервері.

## 20.4. Local-First Data Architecture

Local-First є основним принципом клієнтської роботи з документними даними.

Основний сценарій:
1. Клієнт завантажує потрібні дані та зберігає їх у локальному сховищі.
2. Читання даних виконується локально, коли вони доступні.
3. Локальна мутація одразу відображається в інтерфейсі через optimistic update.
4. Мутація записується в durable local mutation queue.
5. Sync Engine відправляє зміни серверу.
6. Сервер перевіряє автентифікацію, tenant scope, permissions, schema та version.
7. Сервер застосовує прийняту мутацію і фіксує результат.
8. Realtime розсилає підтверджені зміни підписаним клієнтам.
9. Клієнт отримує acknowledgement або canonical server state та оновлює локальну базу.
10. Після втрати мережі клієнт продовжує локальну роботу та синхронізується після reconnect.

Локальний стан не є доказом того, що сервер прийняв зміну. SDK повинен явно розрізняти стани:
- local — зміна збережена локально;
- pending — очікує синхронізації;
- syncing — передається серверу;
- synced — сервер підтвердив застосування;
- conflict — потрібне вирішення конфлікту;
- rejected — сервер відхилив зміну;
- failed — тимчасова або постійна помилка синхронізації.

## 20.5. Client Storage

Передбачити абстракцію локального сховища, щоб SDK не залежав від одного storage engine.

Початковий browser adapter:
- IndexedDB.
- Версіонування локальної схеми.
- Міграції.
- Durable mutation queue.
- Локальні індекси.
- Обмеження обсягу та eviction policy.
- Захист від пошкоджених або застарілих локальних даних.

Додаткові adapters:
- SQLite для Node.js та desktop/mobile середовищ.
- SQLite WASM там, де це виправдано браузерною сумісністю.

Не впроваджувати два storage engines одночасно без чіткого use case. Спочатку реалізувати один надійний browser adapter на IndexedDB.

## 20.6. Sync Protocol

Sync Engine повинен мати формалізований протокол обміну змінами.

Кожна мутація повинна містити:
- mutationId — глобально унікальний ідентифікатор;
- projectId;
- collection;
- documentId;
- operation;
- payload або patch;
- baseVersion;
- clientId;
- actor/session context;
- client timestamp як інформаційне поле, а не джерело істини.

Сервер повинен:
- Ідемпотентно обробляти повторні mutationId.
- Перевіряти актуальну версію документа.
- Перевіряти permissions та tenant isolation.
- Валідувати payload за серверною схемою.
- Застосовувати зміни транзакційно.
- Призначати серверну версію та canonical timestamp.
- Повертати acknowledgement із новою версією або описом конфлікту.
- Підтримувати cursor-based incremental sync.
- Дозволяти повну resync після втрати або застарівання cursor.

Не покладатися на порядок повідомлень WebSocket як на єдину гарантію порядку запису. Порядок та стан повинні визначатися серверними версіями й durable журналом змін.

## 20.7. Conflict Resolution

Для різних типів даних використовувати різні стратегії.

| Тип даних | Стратегія |
|---|---|
| Простий документ без спільного редагування | Optimistic Concurrency Control |
| Налаштування користувача | Last Write Wins з серверним timestamp та чітким scope |
| Лічильники та множини | Атомарні серверні операції або відповідний CRDT |
| Спільне редагування структурованого документа | CRDT після окремого обґрунтування |
| Критичні бізнес-стани | Server-authoritative state machine |
| Платежі та Ledger | Тільки серверні транзакції, без offline commit |

Вимоги:
- Не використовувати Last Write Wins як універсальне вирішення конфліктів.
- Не дозволяти клієнту самостійно затверджувати фінансовий стан.
- Показувати конфлікти та відхилення через SDK.
- Підтримувати повторну синхронізацію після ручного вирішення конфлікту.
- Тестувати конкурентні зміни з кількох клієнтів.

## 20.8. Realtime Engine

Realtime Service забезпечує двосторонню комунікацію клієнта із платформою.

Транспорт:
- WebSocket як основний двосторонній канал.
- HTTP API для початкового завантаження, fallback та resync.
- Moleculer для внутрішньої взаємодії сервісів.
- Kafka для durable business events, а не як заміна WebSocket transport.

Функціональність:
- Authenticated connections.
- Project та tenant scoped channels.
- Document subscriptions.
- Collection/query subscriptions.
- Presence.
- Broadcast messages.
- Connection heartbeat.
- Automatic reconnect з exponential backoff та jitter.
- Subscription recovery.
- Cursor-based resume.
- Backpressure та обмеження outbound queue.
- Connection quotas та rate limiting.
- Graceful shutdown.
- Horizontal scaling через узгоджений pub/sub або event distribution layer.

WebSocket connection не гарантує durable delivery. Після reconnect клієнт повинен відновити стан через cursor/resync механізм.

Presence є ephemeral state. Не використовувати його як джерело істини для бізнесових рішень.

## 20.9. Security Model для BaaS

Кожен запит і subscription повинні проходити перевірку:
- project;
- environment;
- authenticated identity;
- organization/tenant;
- membership;
- role та permissions;
- resource ownership;
- collection/document policy.

Передбачити:
- Public project keys з обмеженими правами.
- Secret server keys.
- JWT sessions.
- Row/document-level access policies.
- Server-side validation.
- Rate limits.
- Audit events.
- Revocation та key rotation.

Клієнт не може самостійно визначати свій tenant або підвищувати власні permissions. WebSocket subscriptions повинні перевіряти доступ при підписці та повторно враховувати revocation/зміну прав.

Не відправляти клієнту документи, які він не має права читати, навіть якщо підписка була створена раніше.

## 20.10. Payments та Local-First Boundary

Payments — окремий server-authoritative домен.

Дозволено:
- Локально відображати optimistic UI state платежу.
- Кешувати історію платежів для читання.
- Показувати pending operation.
- Отримувати підтверджені зміни через Realtime.

Заборонено:
- Вважати локальне створення платежу фактом його проведення.
- Офлайн проводити Ledger entries.
- Дозволяти клієнту змінювати баланс.
- Приймати client timestamp як доказ порядку фінансових операцій.
- Використовувати CRDT для узгодження фінансового Ledger.

Фінансові операції проходять серверну авторизацію, idempotency, PostgreSQL transaction, Ledger invariants та Transactional Outbox. Realtime лише повідомляє клієнтів про підтверджений сервером стан.

## 20.11. Serverless Functions та Triggers

Functions module повинен дозволяти запускати server-side логіку за подіями або розкладом.

Цільові можливості:
- Database triggers.
- Event triggers.
- Scheduled jobs.
- HTTP functions.
- Retry та DLQ.
- Execution logs.
- Timeouts.
- Resource limits.
- Versioning.
- Environment-scoped configuration.
- Secrets management.

Functions не повинні виконуватися всередині API Gateway або Realtime process. Потрібен ізольований execution runtime з обмеженнями ресурсів та безпечним доступом до платформних API.

На першій ітерації дозволити лише контрольовані TypeScript functions. Повноцінний довільний multi-tenant code execution відкласти до появи sandbox isolation та security review.

## 20.12. Storage Service

Передбачити object storage API:
- Upload/download.
- Resumable uploads.
- File metadata.
- Bucket-level access policies.
- Signed URLs.
- Content type validation.
- File size limits.
- Checksums.
- Lifecycle policies.
- Tenant/project quotas.

Бінарні файли не зберігати у PostgreSQL як основний storage. Метадані та права доступу зберігати у PostgreSQL, самі об'єкти — у сумісному object storage.

## 20.13. SaaS Control Plane та Usage Metering

Платформа повинна мати Control Plane для керування проєктами та тарифами.

Вимірювати:
- Database storage.
- Document operations.
- Sync mutations.
- Realtime messages.
- Concurrent WebSocket connections.
- Function invocations та execution time.
- Storage bandwidth.
- File storage.
- API requests.
- Payment processing usage окремо від BaaS usage.

Вимоги:
- Usage events повинні бути ідемпотентними.
- Aggregation повинна бути відтворюваною.
- Ліміти повинні перевірятися сервером.
- Відхилені через quota операції повинні мати зрозумілий error code.
- Billing не повинен залежати від приблизних client-side counters.
- Передбачити Free, Starter, Pro, Business та Enterprise plans.

## 20.14. Цільова архітектура

    DEVELOPER DASHBOARD
             |
         PUBLIC SDK
             |
    HTTP API + WEBSOCKET
             |
        API GATEWAY
             |
    +--------+---------+----------+
    |                  |          |
    v                  v          v
 IDENTITY           DATABASE   REALTIME
                       |          |
                 +-----+-----+    |
                 |           |    |
                 v           v    |
             PostgreSQL  Sync Engine
                              |
                              v
                         Change Log
                              |
                       EVENT INFRASTRUCTURE
                              |
                 +------------+-----------+
                 |            |           |
                 v            v           v
              FUNCTIONS   ANALYTICS    BILLING

       PAYMENTS / TRANSACTIONS / LEDGER
                SERVER AUTHORITATIVE

Це логічна схема відповідальності, а не вимога запускати кожен блок окремим контейнером з першого дня. Фізичний deployment визначається навантаженням, fault boundaries та операційною складністю.

## 20.15. Додаткові етапи реалізації

Ці етапи розширюють попередній roadmap. Не вважати їх виконаними до проходження acceptance criteria.

### Phase 10 — Platform Control Plane
- [ ] Projects та environments.
- [ ] Project configuration.
- [ ] Public/secret API keys.
- [ ] Developer dashboard.
- [ ] SDK initialization contract.
- [ ] API/SDK versioning.
- [ ] Project-level quotas.

Результат: розробник може створити проєкт та підключити його через SDK.

### Phase 11 — Realtime Platform
- [ ] Authenticated WebSocket connections.
- [ ] Project/tenant scoped channels.
- [ ] Document subscriptions.
- [ ] Collection subscriptions.
- [ ] Broadcast.
- [ ] Presence.
- [ ] Heartbeat та reconnect.
- [ ] Backpressure та connection limits.
- [ ] Subscription authorization tests.

Результат: декілька клієнтів отримують авторизовані realtime updates.

### Phase 12 — Local-First SDK
- [ ] TypeScript client SDK.
- [ ] IndexedDB adapter.
- [ ] Local schema migrations.
- [ ] Local mutation queue.
- [ ] Optimistic updates.
- [ ] Mutation acknowledgements.
- [ ] Cursor-based sync.
- [ ] Reconnect та resync.
- [ ] Conflict detection.
- [ ] Sync status API.
- [ ] Multi-client concurrency tests.

Результат: клієнт може працювати з кешованими даними без мережі та синхронізувати зміни після reconnect.

### Phase 13 — Database BaaS
- [ ] Collections/documents API.
- [ ] Schema validation.
- [ ] Query/filter/index model.
- [ ] Pagination.
- [ ] Document versioning.
- [ ] Change log.
- [ ] Access policies.
- [ ] Realtime integration.
- [ ] Tenant isolation tests.

Результат: розробник може використовувати FinFlow як керований backend для документних даних.

### Phase 14 — Storage та Functions
- [ ] Object storage adapter.
- [ ] Buckets та policies.
- [ ] Signed URLs.
- [ ] Resumable upload.
- [ ] Function registry.
- [ ] Event/database triggers.
- [ ] Scheduled jobs.
- [ ] Execution limits.
- [ ] Retry та DLQ.

Результат: платформа надає контрольовані Storage та Functions API.

### Phase 15 — Platform Billing та Production Hardening
- [ ] Usage metering.
- [ ] Quotas та enforcement.
- [ ] Plans та subscriptions.
- [ ] Usage dashboard.
- [ ] Realtime scaling tests.
- [ ] Sync recovery tests.
- [ ] Multi-node failover tests.
- [ ] Security review.
- [ ] SDK documentation.
- [ ] Self-hosted deployment guide.

Результат: перевірена BaaS-платформа з вимірюваним використанням та операційною моделлю SaaS.

## 20.16. Acceptance Criteria для Local-First

Функціональність не вважається готовою, поки автоматизовані тести не підтвердять:

1. Клієнт читає вже синхронізовані дані без мережі.
2. Локальна мутація одразу відображається у UI.
3. Мутація переживає перезавантаження сторінки до синхронізації.
4. Після reconnect мутація доставляється серверу.
5. Повторна доставка тієї самої мутації не створює дубль.
6. Сервер відхиляє мутацію без permissions.
7. Застарілий baseVersion породжує контрольований conflict.
8. Два клієнти можуть паралельно змінювати дані без тихої втрати змін.
9. Cursor дозволяє продовжити синхронізацію без повного завантаження всіх даних.
10. Застарілий або недійсний cursor запускає повну resync.
11. Втрата WebSocket не призводить до втрати durable local mutations.
12. Realtime reconnect відновлює subscriptions та актуальний стан.
13. Відкликаний доступ припиняє подальше отримання захищених даних.
14. Фінансові операції неможливо підтвердити лише локальною мутацією.
15. Тести покривають duplicate delivery, out-of-order messages, reconnect, process restart та concurrent writes.

## 20.17. Архітектурні обмеження

- Зберігати Moleculer як основу backend відповідно до попередніх розділів.
- Не замінювати Moleculer іншим microservice framework.
- Не змішувати внутрішній Moleculer transporter, Kafka business events та клієнтський WebSocket protocol.
- Не використовувати WebSocket як durable message broker.
- Не використовувати Redis як єдине durable сховище мутацій.
- Не робити клієнтську базу джерелом істини для серверних бізнес-даних.
- Не застосовувати Local-First правила до Ledger та підтвердження платежів.
- Не впроваджувати CRDT без конкретної моделі даних та тестів коректності.
- Не створювати власний distributed database engine на першому етапі.
- Не запускати довільний користувацький код без sandbox isolation.
- Не розбивати логічні модулі на окремі сервіси лише заради кількості мікросервісів.
- Усі нові протоколи повинні мати версіоновані контракти.
- Усі sync та realtime операції повинні мати authorization, quotas та observability.

## 20.18. Інструкція AI-агенту щодо стратегічного розширення

Поточний FinFlow є фінансовою SaaS-платформою. Розширення до Local-First BaaS є наступною стратегічною ціллю, а не дозволом переписувати існуюче фінансове ядро.

Перед реалізацією:
1. Проаналізуй поточну структуру репозиторію та існуючі сервіси.
2. Визнач, які можливості вже реалізовані, частково реалізовані або відсутні.
3. Не дублюй існуючі Identity, Realtime, Billing, Events та API Gateway модулі.
4. Склади ADR для Sync Protocol, Local Storage та Conflict Resolution.
5. Визнач межі між BaaS document data та фінансовими доменами.
6. Реалізовуй roadmap послідовно, не позначай невиконані пункти завершеними.
7. Для кожного етапу додавай unit, integration, contract та E2E тести.
8. Оновлюй документацію відповідно до фактичної поведінки.
9. Не ламай сумісність наявних API без версіонованої міграції.
10. Після кожного етапу надавай звіт: зміни, тести, обмеження та відомі ризики.

Головний пріоритет — коректний Sync Engine та безпечна межа між Local-First даними й server-authoritative фінансами. Саме це відрізнятиме платформу від набору CRUD endpoints із WebSocket.

## 20.19. Phase 16 — Scalability & Operability

ADR: **Sync logіка живе в PostgreSQL, realtime лише інвалідує, Kafka лише розподіляє, клієнт лише оптимістично відображає.**

Масштабувати потрібно окремо gateway, realtime, outbox relay, functions та read-model — це різні профілі навантаження.

### Реалізовані scale primitives
- [x] Outbox claim через `FOR UPDATE SKIP LOCKED` у транзакції: декілька реплік не перетимають одну чергу.
- [x] Lease (`locked_at`, `locked_by`, `locked_at` heartbeat) та відновлення завислих рядків після crash.
- [x] Статуси `pending → claimed → sent/dead`, backoff з `next_attempt_at`, DLQ після ліміту спроб.
- [x] Kafka topics створюються з `KAFKA_TOPIC_PARTITIONS` та `KAFKA_TOPIC_REPLICATION_FACTOR`; ключ партиціонування — `partitionKey` події (tenant/project scope).
- [x] Consumer group для replay-safe event relay; бізнес-споживачі не покладаються на WebSocket як на broker.
- [x] Realtime fanout через Redis pub/sub: кожен вузол віддає подію лише своїм локальним сокетам у цільові room, без sticky sessions.
- [x] Dedupe подій у Redis з in-memory fallback; presence як TTL-ключі, не як джерело істини.
- [x] Юніт-тести валідації та доставки fanout-повідомлень.

### Реалізовано в другій ітерації
- [x] PgBouncer transaction pooling (`pgbouncer:6432`) і жорсткі ліміти пулу на сервіс; міграції йдуть напряму в Postgres.
- [x] Requeue outbox-подій скидає `status`, `locked_at`, `locked_by`, `next_attempt_at`, `dead_lettered_at`, `attempts`.
- [x] Usage events через outbox/Kafka (`usage.recorded`), idempotent `usage_records`, Redis reservation enforcement і періодична звірка з PostgreSQL.
- [x] `QUOTA_EXCEEDED` (HTTP 429) як типова помилка для payment-processing quota; клієнтські лічильники не є доказом usage.
- [x] E2E-перевірка: після durable usage = 50 на free plan `POST /payments` повертає 429 `QUOTA_EXCEEDED`.

### Наступні кроки
- [ ] Read replica для Dashboard/Analytics/Usage (_не_ для Ledger).
- [ ] Партиціонування `outbox`, `change_log`, `usage_records`, `audit_log` за tenant/project + month.
- [ ] Індекси sync: `(project_id, revision, id)` та `(project_id, mutation_id) UNIQUE`.
- [ ] TTL/архівація change log та outbox після доставки.
- [ ] Підключити BaaS document/sync/realtime/block storage метрики до того самого usage contract.
- [ ] Serverless functions у ізольованому runtime з concurrency/CPU/memory/time limits, immutable versions і secrets per environment.
- [ ] Load test N WebSocket connections per node; multi-node fanout test (A → B).
- [ ] Outbox concurrency test: 3 репліки, 0 дублів, доставка після crash.
- [ ] Postgres failover/replica lag test та quota burst test.

Результат: platform primitives, що дозволяють масштабувати окремі компоненти без зміни фінансового ядра та клієнтського протоколу.
