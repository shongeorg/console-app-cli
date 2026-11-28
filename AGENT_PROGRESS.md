# Agent Progress

## Current task

Пріоритет 1, п. 6 (AGENT_TASKS.md) — колізії назв і аліасів команд.

## Status

done

## Files changed

- `src/commands/NoteByIdCommand.js` — прибрано аліас `n`; він належить `notes`. Фактична поведінка `getCommand('n')` не змінилася (раніше перемагав `notes` завдяки порядку реєстрації).
- `src/commands/HistoryCommand.js` — прибрано аліас `h`; він належить `help`. Залишено `hist`.
- `src/commands/index.js` — додано `findCommandCollisions(map)`: знаходить токен, який претендують дві різні команди, включно з випадком «аліас = назва іншої команди». Реєстр перевіряється при завантаженні й кидає помилку замість тихого перевизначення.
- `README.md` — задокументовано власників `n`/`h` і те, що інші аліаси збережені.
- `tests/commands/aliases.test.js` — нові тести: відсутність колізій у реальному реєстрі, пошук за всіма назвами й аліасами, колишні колізії, детекція дублікатів і аліасу, що перекриває назву.

Попередні виконані етапи:
- Пріоритет 1, п. 5 — валідація команд і санітизація помилок (коміт `3d9bb59`).
- Пріоритет 1, п. 4 — спільний readline-контролер (`4e6d016`).
- Пріоритет 0, п. 2–3 / п. 7 — `cd2c5d0`; п. 1 — `eca4f4a`; Docker-БД — `a0f0e37`.

## Tests executed

- `npm run test:file -- tests/commands/aliases.test.js tests/commands/index.test.js` — 47 тестів, 47 pass, 0 fail.
- `npm test` — 186 тестів, 186 pass, 0 fail (16 файлів; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- `setupCompletion()` у `src/utils/completion.js` досі вішає власний `keypress`-слухач на `process.stdin`; основний CLI його не викликає, але функція лишається потенційним джерелом конфлікту зі спільним контролером вводу.
- Пріоритет 2, п. 8–12: lifecycle Prisma, race-safe мутації, оптимізація статистики, конфігурація/env-парсер.

## Next task

Пріоритет 2, п. 8 — централізувати lifecycle Prisma: прибрати async-обробник з події `exit`, обробляти SIGINT/SIGTERM в одному шляху graceful shutdown у точці входу, відключення Prisma рівно один раз, коректні exit-коди.

## Last completed step

`npm test` → 186/186 pass після усунення колізій аліасів і додання перевірки реєстру.
