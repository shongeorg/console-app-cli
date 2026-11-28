# Agent Progress

## Current task

Пріоритет 3, п. 15 (AGENT_TASKS.md) — межі сервісів і команд.

## Status

done

## Files changed

- `src/commands/BaseCommand.js` — видалено getter `prisma`, який давав командам прямий доступ до `PrismaClient`. Це був єдиний витік БД в шар команд (`getPrisma`/share клієнта тепер доступний лише сервісам і `src/lib`). Публічна поведінка команд не змінилася — жоден виклик чи тест його не використовував.
- `src/commands/HistoryCommand.js` — обробляє результат `clearHistory()`: замість безумовного `History cleared` показує помилку, коли очищення не вдалося (наприклад, каталог замість файлу). Повернувся до узгодженої поведінки інших команд — повідомляти про невдалу операцію.
- `tests/commands/serviceBoundaries.test.js` — нові регресійні тести: команди не містять `getPrisma`/`new PrismaClient`/`@prisma/client`; сервіси не друкують у термінал і не імпортують `dd`/`table`/`prompts`/`completion`/`node:readline`; `BaseCommand` не оголює `prisma`; `HistoryCommand` розрізняє успішне й неуспішне очищення історії.

Огляд підтвердив: Prisma-запити вже були лише в сервісах; усі повернення консистентні (`update` → `object|null`, `delete` → `boolean`, `create` → `object`, запити → масив), `P2025`/`P2003` обробляються в сервісах, форматування/термінал — лише в командах. Зайвих абстракцій не додавав, публічну поведінку без потреби не міняв.

Попередні виконані етапи:
- Пріоритет 3, п. 14 — надійність історії (`8d4c973`).
- Пріоритет 3, п. 13 — одна точка входу (`7a7865d`).
- Пріоритет 2, п. 12 — `.env` парсер і пріоритет оточення (`0c7460e`).
- Пріоритет 2, п. 11 — provider/config і валідація `DATABASE_URL` (`711e97d`).
- Пріоритет 2, п. 10 — server-side count/groupBy (`e340a23`).
- Пріоритет 2, п. 9 — race-safe мутації (`01c89b3`).
- Пріоритет 2, п. 8 — централізація shutdown (`39ff477`).
- Пріоритет 1, п. 6 — колізії аліасів (`78a73e9`).
- Пріоритет 1, п. 5 — валідація й санітизація помилок (`3d9bb59`).
- Пріоритет 1, п. 4 — спільний readline-контролер (`4e6d016`).
- Пріоритет 0 та Docker-БД — `cd2c5d0`, `eca4f4a`, `a0f0e37`.

## Tests executed

- `npm run test:file -- tests/commands/serviceBoundaries.test.js tests/utils/history.test.js` — 23 тести, 23 pass, 0 fail.
- `npm test` — 240 тестів, 240 pass, 0 fail (22 файли; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- `setupCompletion()` у `src/utils/completion.js` досі вішає власний `keypress`-слухач на `process.stdin`; основний CLI його не викликає.
- У тестовій БД лишились старі синтетичні категорії з попередніх прогонів; поточні тести не збільшують їх кількість.
- Пріоритет 4 (покриття тестами) і фінальна звірка diff/статичних перевірок — далі.

## Next task

Пріоритет 4 — переглянути раннер і каталоги тестів, посилити покриття згідно зі списком (реєстрація/аліаси, аргументи, required fields, password cleanup, CRUD, not-found, статистика, archived, конфіг, відсутній `DATABASE_URL`, пошкоджена історія, graceful shutdown). Unit-тести з моком Prisma відокремити від інтеграційних на реальній БД; жодних тестів на виробничу БД і деструктивних міграцій.

## Last completed step

`npm test` → 240/240 pass після прибраного Prisma-гетера в `BaseCommand` і коректної обробки результату `clearHistory()` у `HistoryCommand`.
