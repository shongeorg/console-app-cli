# Agent Progress

## Current task

Пріоритет 1, п. 5 (AGENT_TASKS.md) — валідація вводу та обробка помилок у всіх командах.

## Status

done

## Files changed

- `src/utils/errors.js` — нові чисті функції `sanitizeErrorMessage()`, `formatError()`, `logDevDetails()`: однорядкові повідомлення без URL з кредитами, `password=`/`api_key=`/`token=` тощо; деталі(stack) пишуться тільки при `NODE_ENV=development` і теж санітизуються.
- `src/commands/BaseCommand.js` — `validateNumber()` тепер вимагає додатний безпечний integer і не приймає об’єкти/негативні значення; `parseJSON()` приймає тільки об’єкт (не `null`, масив чи рядок); додано `validateString()`, `ensureNoArguments()`, `reportError()`.
- `src/commands/CreateNoteCommand.js` — `title`/`content` мають бути непорожніми рядками; помилки створення йдуть через `reportError()`.
- `src/commands/CreateCategoryCommand.js`, `src/commands/SearchNotesCommand.js` — інтерактивні відповіді обрізаються.
- `src/commands/UpdateNoteCommand.js` — порожня відповідь зберігає поточне значення (як обіцяно в коментарі), вибір категорії валідується, усі сервісні виклики в одному `try/catch`.
- `src/commands/HelpCommand.js`, `NotesCommand.js`, `CategoriesCommand.js`, `StatsCommand.js`, `ExitCommand.js` — відхиляють неочікувані аргументи з `Usage:`.
- `src/commands/HistoryCommand.js` — відхиляє невідомі дії замість тихого показу історії.
- `src/commands/ArchiveNoteCommand.js`, `DeleteNoteCommand.js`, `src/index.js` — сирі `error.message` замінено на санітизовані повідомлення; у REPL додано `logDevDetails()`.
- `src/lib/input.js` — `question()` тепер реєструє waiter до запису тексту запитання (усунено можливий race з миттєвою відповіддю у тестах).
- `tests/utils/errors.test.js`, `tests/commands/validation.test.js` — нові регресійні тести.

Попередні виконані етапи:
- Пріоритет 1, п. 4 — спільний readline-контролер (коміт `4e6d016`).
- Пріоритет 0, п. 2–3 та Пріоритет 1, п. 7 — `cd2c5d0`.
- Пріоритет 0, п. 1 — `eca4f4a`.
- Пріоритет 5, п. 16–21 — локальний PostgreSQL у Docker (`a0f0e37`).

## Tests executed

- `npm run test:file -- tests/utils/errors.test.js tests/commands/validation.test.js tests/commands/CreateNoteCommand.test.js tests/lib/input.test.js` — 27 тестів, 27 pass, 0 fail.
- `npm test` — 177 тестів, 177 pass, 0 fail (15 файлів; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- Пріоритет 1, п. 6: колізія аліаса `n` (`notes` / `note`) і `h` (`help` / `history`) — потребує виправлення й тестів.
- `setupCompletion()` у `src/utils/completion.js` досі вішає власний `keypress`-слухач на `process.stdin`; основний CLI його не викликає, але функція залишається потенційним джерелом конфлікту.
- Пріоритет 2, п. 8–12: lifecycle Prisma, race-safe мутації, оптимізація статистики, конфігурація/env-парсер.

## Next task

Пріоритет 1, п. 6 — виявити дублікати назв/аліасів під час реєстрації, надати кожному аліасу одного власника, зберегти вживані аліаси де можливо, додати тести пошуку за назвою/аліасом і дублікатів.

## Last completed step

`npm test` → 177/177 pass після посилення валідації команд і санітизації помилок.
