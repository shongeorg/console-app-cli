# Agent Progress

## Current task

Пріоритет 0, п. 2–3 та Пріоритет 1, п. 7 (AGENT_TASKS.md).

## Status

done

## Files changed

- `src/utils/prompts.js` — `password()` переписаний на єдиний механізм `readline.emitKeypressEvents` + raw mode: немає ехо, слухачі знімаються, raw-стан і курсор відновлюються на Enter/Ctrl+C/помилці/EOF; порожній ввід повертає `''`. Додано `ANSI.dim`, який раніше використовувався без оголошення.
- `tests/utils/password.test.js` — нові тести зі штучними потоками: Enter, порожній ввід, backspace, EOF, Ctrl+C, відновлення raw-режиму та видалення слухачів.
- `tests/commands/index.test.js` — 8 випадків `assert.doesNotThrow(async () => ...)` замінено на `await assert.doesNotReject(...)`, щоб асинхронні помилки не ігнорувалися.

Попередні виконані етапи:
- Пріоритет 0, п. 1 — `src/commands/CreateNoteCommand.js` + `tests/commands/CreateNoteCommand.test.js` (коміт `eca4f4a`).
- Пріоритет 5, п. 16–21 — локальний PostgreSQL у Docker (коміт `a0f0e37`).

## Tests executed

- `npm run test:file -- tests/utils/password.test.js` — 7 тестів, 7 pass, 0 fail.
- `npm run test:file -- tests/commands/index.test.js` — 38 тестів, 38 pass, 0 fail.
- `npm test` — 157 тестів, 157 pass, 0 fail (12 файлів; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- Пріоритет 1, п. 4: головний CLI в `src/index.js` і промпти в `src/utils/prompts.js` створюють окремі readline-інтерфейси над одним stdin — можливі конфлікти в інтерактивних командах (`update-note`, `create-category`, `delete-note`).
- Пріоритет 1, п. 5: валідація аргументів/помилки в частині команд ще не повністю приведена до єдиного вигляду.
- Пріоритет 1, п. 6: можливий колізійний аліас `n` (`notes` / `note`) — потребує перевірки.
- Пріоритет 2, п. 8–12: lifecycle Prisma, race-safe мутації, оптимізація статистики, конфігурація/env-парсер.

## Next task

Пріоритет 1, п. 4 — об'єднати lifecycle readline: один власник stdin, детерміноване очищення, коректне повернення керування до головного CLI після промптів, тести послідовних промптів.

## Last completed step

`npm test` → 157/157 pass після перепису `password()`, додавання `ANSI.dim` і виправлення асинхронних тверджень.
