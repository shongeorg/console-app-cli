# console-app-cli

Інтерактивний консольний застосунок для керування нотатками та категоріями.
Node.js (ESM) + Prisma + локальний PostgreSQL у Docker Compose.

## Локальний запуск (Windows PowerShell)

### 1. Передумови

- Встановлений і запущений Docker Desktop (Compose v2).
- Node.js версії з `.nvmrc` та npm.

### 2. Конфігурація

Скопіюйте `.env.example` у `.env`, **не перезаписуючи наявний `.env`**:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

`.env` містить локальні облікові дані для розробки та два URL-и:

- `DATABASE_URL` — основна база `consoleapp_dev`, яку використовує CLI;
- `TEST_DATABASE_URL` — окрема база `consoleapp_test` для інтеграційних тестів.

Обидва URL-и мають вказувати на `localhost`. Тестовий runner відхилить будь-який
`TEST_DATABASE_URL`, що не є локальним або не містить `test` в імені бази.

Провайдер бази визначений у `prisma/schema.prisma` як `postgresql`, тому
`DATABASE_URL` має починатися з `postgresql://` або `postgres://`. Порожній,
пошкоджений або не-postgres URL викличе чітку помилку запуску; самий URL
не друкується. SQLite у цьому проєкті не використовується.

Значення, уже задані в оточенні процесу, мають пріоритет над файлом: `initConfig()`
не перезаписує існуючі змінні (навіть порожні). Парсер `.env` приймає `export KEY=…`,
обрізає пробіли, підтримує котирування, `=` у значеннях та inline-коментарі
лише для некотованих значень; помилки валідації ніколи не друкують секрети.

### 3. Встановлення залежностей

```powershell
npm ci
```

### 4. База даних у Docker

```powershell
npm run db:up
npm run db:status
```

Дочекайтеся стану `healthy` (healthcheck використовує `pg_isready`).
Порт `5432` відкритий тільки на `127.0.0.1`.

### 5. Prisma

```powershell
npm run prisma:generate
npm run db:migrate
```

`db:migrate` застосовує наявну історію міграцій без скидання бази.

### 6. Тестова база

```powershell
npm run db:test:setup
```

Команда створить `consoleapp_test` (якщо її ще немає) і застосує до неї ті самі
міграції. Після цього `npm test` автоматично використовує `TEST_DATABASE_URL`.

### 7. Запуск CLI

```powershell
npm start
```

Для режиму розробки з перезапуском:

```powershell
npm run dev
```

У REPL введіть `help`, щоб побачити список команд.

### 8. Тести

```powershell
npm test
```

Юніт-тести (команди з підміняними сервісами, утиліти, конфіг) лежать у `tests/`,
а інтеграційні з реальною БД — окремо в `tests/integration/`. Їх можна запускати
окремо:

```powershell
npm run test:unit
npm run test:integration
```

Інтеграційні тести вимагають валідного `TEST_DATABASE_URL` (локальний хост і назва
бази з `test`); без нього раннер зупиняється, не торкаючись `DATABASE_URL`.
Окремі файли можна передати як аргументи:

```powershell
npm run test:file -- tests/integration/NoteService.test.js
```

Prisma-з'єднання закривається централізовано після всього прогону — окремі тести
його не закривають.

### 9. Зупинка бази (без видалення даних)

```powershell
npm run db:down
```

`$env:LOCALAPPDATA` / Docker volume `console-app-cli_db-data` зберігає дані.
`db:down` лише зупиняє контейнер — він **не** видаляє volume.

### 10. Діагностика

```powershell
npm run db:logs
docker compose exec db pg_isready -U consoleapp -d consoleapp_dev
```

## Команди та аліаси

Реєстр перевіряє унікальність назв й аліасів під час завантаження: якщо два класи
претендують на один токен, CLI завершиться з помилкою замість тихого перевизначення.

Однобуквені аліаси мають одного власника:

- `n` → `notes` (список нотаток); для нотатки за ID — `note <id>`;
- `h` → `help`; для історії — `hist` або `history`.

Решта вживаних аліасів збережена: `create`/`new`/`add`, `edit`/`update`,
`stats`/`info`, `search`/`find` та інші. Повний список доступний через `help`.

Історія команд зберігається в `~/.console-app-history` по одній команді на рядок
(обмеження — 1000 останніх записів). Шлях можна змінити через
`CONSOLE_APP_HISTORY_FILE`. Пошкоджений файл переміщається в `.corrupt-*`, а помилки
читання/запису повідомляються, а не ігноруються.

## Структура

- `src/index.js` — точка входу CLI (реєстр команд, історія, completion).
- `src/commands/` — команди та спільний `BaseCommand`.
- `src/services/` — доступ до даних через Prisma.
- `src/lib/` — конфігурація та синглтон PrismaClient.
- `prisma/` — схема, єдина початкова міграція, seeds.
- `tests/` — юніт-тести; `tests/integration/` — тести з реальною тестовою БД.
- `AGENT_TASKS.md` / `AGENT_PROGRESS.md` — специфікація та прогрес агентської роботи.

## Seeds

```powershell
npm run seeds
```

 Seeds додають синтетичні дані до поточної `DATABASE_URL`; не запускайте їх проти
тестової або сторонньої бази.
