# Agent Progress

## Current task

Пріоритет 5 (AGENT_TASKS.md, п. 16–21) — локальний PostgreSQL у Docker Compose для `console-app-cli`.

## Status

done (локальна БД розгорнута, перевірена; CLI та тести працюють через неї)

## Files changed

- `docker-compose.yml` — сервіс `db` (postgres:16-alpine), volume, healthcheck, порт тільки на localhost.
- `.env` — переписаний на локальні Docker-з'єднання (`DATABASE_URL`, `TEST_DATABASE_URL`, `POSTGRES_*`). Старий файл збережено поза репозиторієм у temp-папці OpenCode.
- `.env.example` — синхронізований із реальною конфігурацією.
- `package.json` — скрипти `db:up`, `db:down`, `db:logs`, `db:status`, `db:test:setup`, `prisma:generate`, `db:migrate`.
- `scripts/setup-test-db.js` — створює виділену тестову базу (з валідацією, що вона локальна) і застосовує міграції.
- `tests/run.js` — якщо задано `TEST_DATABASE_URL`, валідую його й використовує для тестів, щоб не писати в робочу БД.
- `README.md` — покрокові команди для Windows PowerShell.
- `AGENT_TASKS.md` — доданий у репозиторій як специфікація (без змін вмісту).

## Tests executed

- `npm ci` — 13 пакетів встановлено, lockfile не змінено.
- `npm run db:up` — контейнер `console-app-db` запущено.
- `npm run db:status` — `Up (healthy)`, порт `127.0.0.1:5432`.
- `npm run prisma:generate` — Prisma Client v6.4.1 згенеровано.
- `npm run db:migrate` — міграцію `20250301171236_init` застосовано до `consoleapp_dev`.
- `npm run db:test:setup` — базу `consoleapp_test` створено, міграцію застосовано.
- `npm test` — **143 тести, 143 pass, 0 fail** ( інтеграційні тести працюють на `consoleapp_test`).

## Unresolved issues

- Початковий P0-баг ще не виправлений: `CreateNoteCommand` деструктурує результат `getRequiredFields()`, який може бути `null` → `TypeError` замість повідомлення користувачу.
- `.env` тепер відстежується Git за явним розпорядженням користувача (навчальний публічний репо) і містить лише локальні розробницькі облікові дані.
- `docker-compose.yml` створює тільки БД; контейнери Strapi/frontend з іншого проєкту тут не належать.

## Next task

Пріоритет 0, п. 1 — виправити обробку обов'язкових полів у `CreateNoteCommand` і додати регресійні тести (missing title/content/categoryId + валідний ввід).

## Last completed step

`npm test` → 143/143 pass на локальній тестовій БД; статус і результати записано сюди.
