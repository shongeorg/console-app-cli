# Agent Progress

## Current task

Пріоритет 2, п. 8 (AGENT_TASKS.md) — централізація lifecycle Prisma.

## Status

done

## Files changed

- `src/lib/prisma.js` — прибрано всі `process.on(...)` обробники; модуль тепер володіє лише створенням/підключенням/відключенням клієнта. `disconnectPrisma()` став ідемпотентним: паралельні виклики діляться одним `$disconnect()`.
- `src/lib/shutdown.js` — новий `createShutdownController()`: один шлях для normal close, SIGINT, SIGTERM і фатальних помилок. Закриває ввод, відключає Prisma рівно один раз, виставляє exit code (0 / 130 / 143 / 1) і викликає `exit`. Повторні виклики зливаються; помилки санітизуються через `formatError()`.
- `src/index.js` — lifecycle створюється у точці входу; усі сигнали та `uncaughtException`/`unhandledRejection` йдуть через нього. Додано обробку `SIGINT` від readline і процесу без подвійного виводу.
- `src/commands/ExitCommand.js` — більше не викликає `disconnectPrisma()`/`process.exit()` напряму; закриває спільний input-контролер, чим запускає єдиний shutdown-шлях.
- `src/lib/input.js` — `close()` ідемпотентний, `prompt()`/`resume()`/`question()` блокуються після закриття; додано `isClosed()`.
- `tests/lib/shutdown.test.js`, `tests/lib/prisma.test.js`, `tests/lib/input.test.js`, `tests/commands/exit.test.js` — регресійні тести.

Попередні виконані етапи:
- Пріоритет 1, п. 6 — колізії аліасів (коміт `78a73e9`).
- Пріоритет 1, п. 5 — валідація й санітизація помилок (`3d9bb59`).
- Пріоритет 1, п. 4 — спільний readline-контролер (`4e6d016`).
- Пріоритет 0, п. 2–3 / п. 7 — `cd2c5d0`; п. 1 — `eca4f4a`; Docker-БД — `a0f0e37`.

## Tests executed

- `npm run test:file -- tests/lib/shutdown.test.js tests/lib/prisma.test.js tests/lib/input.test.js tests/commands/exit.test.js` — 22 тести, 22 pass, 0 fail.
- `npm test` — 196 тестів, 196 pass, 0 fail (18 файлів; інтеграційні тести на `consoleapp_test`).
- Smoke: дочірній процес `node src/index.js` з командою `exit` завершився з кодом `0` і надрукував `Bye!`. `SIGTERM` через `process.kill` на Windows завершує процес як сигнал (не через JS-обробник), тому exit code 143 перевірено юніт-тестом контролера.

## Unresolved issues

- Root `index.js` (`package.json.main`) досі містить застарілу реалізацію з окремим `PrismaClient` — це окрема задача п. 13; `npm start` використовує `src/index.js`.
- `setupCompletion()` у `src/utils/completion.js` досі вішає власний `keypress`-слухач на `process.stdin`; основний CLI його не викликає.
- Пріоритет 2, п. 9–12: race-safe мутації, оптимізація статистики, конфігурація/env-парсер.

## Next task

Пріоритет 2, п. 9 — зробити операції update/delete race-safe: використати одну мутацію з обробкою Prisma not-found замість окремої перевірки існування, зберегти поточні повідомлення «not found», додати тести на відсутні записи та constraint-помилки.

## Last completed step

`npm test` → 196/196 pass після централізації shutdown і ідемпотентного Prisma disconnect.
