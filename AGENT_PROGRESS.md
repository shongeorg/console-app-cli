# Agent Progress

## Current task

Пріоритет 0, п. 1 (AGENT_TASKS.md) — обробка обов'язкових полів у `CreateNoteCommand`.

## Status

done

## Files changed

- `src/commands/CreateNoteCommand.js` — результат `getRequiredFields()` перевіряється до деструктурування; за відсутності полів команда повертається з повідомленням, не створюючи нотатку.
- `tests/commands/CreateNoteCommand.test.js` — нові регресійні тести (missing title/content/categoryId, некоректний categoryId, відсутня категорія, валідний ввід). Заглушки сервісів локальні для кожного тесту, без глобальних хуків, щоб не зачіпати інші тестові файли.

Попередній виконаний етап (Пріоритет 5, локальна БД у Docker): `docker-compose.yml`, `.env`, `.env.example`, `package.json`, `scripts/setup-test-db.js`, `tests/run.js`, `README.md`, `AGENT_TASKS.md`. Закомічено як `a0f0e37`.

## Tests executed

- `npm run test:file -- tests/commands/CreateNoteCommand.test.js` — 7 тестів, 7 pass, 0 fail.
- `npm test` — 150 тестів, 150 pass, 0 fail (11 файлів; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- Пріоритет 0, п. 2: `password()` у `src/utils/prompts.js` одночасно використовує `rl.question()` і `process.stdin.on('data')`, не прибирає слухачів і не відновлює стан термінала.
- Пріоритет 0, п. 3: `ANSI.dim` використовується в `prompts.js`, але не оголошений у локальному `ANSI`.
- Пріоритет 1, п. 7: в `tests/commands/index.test.js` є `assert.doesNotThrow(async () => ...)`, що не перевіряє асинхронні помилки.

## Next task

Пріоритет 0, п. 2 — виправити password prompt: один механізм вводу, без ехо, відновлення стану термінала, коректна обробка Enter/Ctrl+C/порожнього вводу, тести.

## Last completed step

`npm test` → 150/150 pass після фіксу обов'язкових полів у `CreateNoteCommand`.
