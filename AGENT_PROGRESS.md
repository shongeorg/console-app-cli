# Agent Progress

## Current task

Пріоритет 1, п. 4 (AGENT_TASKS.md) — об'єднати readline-lifecycle: один власник stdin, детерміноване очищення, коректне повернення керування до головного CLI.

## Status

done

## Files changed

- `src/lib/input.js` — новий спільний контролер вводу: одна readline-інтерфейсна інстанція, диспетчеризація рядка або в активний промпт, або в головний цикл команд; заборона одночасних промптів; `suspend()`/`resume()` для прихованого вводу; `onLine()`, `onClose()`, `close()`.
- `src/index.js` — REPL більше не створює власний `readline.createInterface`; використовує `createInputController()`/`setInputController()`, `io.onLine()`, `io.onClose()`, `io.prompt()`. Completer збережено.
- `src/utils/prompts.js` — `prompt()`, `confirm()`, `select()`, `multiSelect()` працюють через спільний контролер (`io.question`) замість окремих readline-інтерфейсів; додано опційну ін'єкцію `options.io` для тестів; прибрано `createRL()`. `password()` тепер призупиняє головний REPL на час прихованого вводу і гарантовано повертає його в `finally`.
- `tests/lib/input.test.js` — нові тести: маршрутизація рядків у головний цикл, споживання відповіді промптом, послідовні промпти й виконання команди після них, відхилення паралельного промпту, suspend/resume для пароля (успіх і Ctrl+C).

Попередні виконані етапи:
- Пріоритет 0, п. 2–3 та Пріоритет 1, п. 7 — `src/utils/prompts.js`, `tests/utils/password.test.js`, `tests/commands/index.test.js` (коміт `cd2c5d0`).
- Пріоритет 0, п. 1 — `src/commands/CreateNoteCommand.js` (коміт `eca4f4a`).
- Пріоритет 5, п. 16–21 — локальний PostgreSQL у Docker (коміт `a0f0e37`).

## Tests executed

- `npm run test:file -- tests/lib/input.test.js tests/utils/password.test.js tests/utils/prompts.test.js` — 21 тест, 21 pass, 0 fail.
- `npm test` — 164 тести, 164 pass, 0 fail (13 файлів; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- Пріоритет 1, п. 5: валідація аргументів/помилки в частині команд ще не приведена до єдиного вигляду.
- Пріоритет 1, п. 6: можливий колізійний аліас `n` (`notes` / `note`) — потребує перевірки.
- `setupCompletion()` у `src/utils/completion.js` досі вішає власний `keypress`-слухач на `process.stdin`, але головний CLI його не використовує — його слід прибрати або перевести на спільний контролер у межах п. 5/6.
- Пріоритет 2, п. 8–12: lifecycle Prisma, race-safe мутації, оптимізація статистики, конфігурація/env-парсер.

## Next task

Пріоритет 1, п. 5 — валідація вводу та обробка помилок у всіх командах: перевірка ID, рядків, чисел і додаткових аргументів на межі команди; без витоку URL/секретів у звичайний вивід.

## Last completed step

`npm test` → 164/164 pass після впровадження спільного контролера вводу й оновлення промптів.
