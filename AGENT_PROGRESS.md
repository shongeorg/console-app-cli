# Agent Progress

## Current task

Пріоритет 3, п. 13 (AGENT_TASKS.md) — перегляд точок входу.

## Status

done

## Files changed

- `index.js` — застаріла реалізація (146 рядків: власний `PrismaClient`, `readline`, дубльовані команди, `hello`, прямий `process.exit`) замінена на 3-рядкову сумісну обгортку `import './src/index.js'`. `package.json.main` і `node index.js` працюють через канонічний старт.
- `tests/entryPoints.test.js` — нові тести: `main`/скрипти вказують на правильні файли; root `index.js` не містить власного Prisma/readline; smoke-запуск `node index.js` і `node src/index.js` із командою `exit` завершується кодом 0 і друкує `Welcome`/`Bye!`.

`src/index.js` не змінювався — він залишається єдиною канонічною реалізацією (`npm start`, `npm run dev`, пряме виконання).

Попередні виконані етапи:
- Пріоритет 2, п. 12 — `.env` парсер і пріоритет оточення (коміт `0c7460e`).
- Пріоритет 2, п. 11 — provider/config і валідація `DATABASE_URL` (`711e97d`).
- Пріоритет 2, п. 10 — server-side count/groupBy (`e340a23`).
- Пріоритет 2, п. 9 — race-safe мутації (`01c89b3`).
- Пріоритет 2, п. 8 — централізація shutdown (`39ff477`).
- Пріоритет 1, п. 6 — колізії аліасів (`78a73e9`).
- Пріоритет 1, п. 5 — валідація й санітизація помилок (`3d9bb59`).
- Пріоритет 1, п. 4 — спільний readline-контролер (`4e6d016`).
- Пріоритет 0 та Docker-БД — `cd2c5d0`, `eca4f4a`, `a0f0e37`.

## Tests executed

- `npm run test:file -- tests/entryPoints.test.js` — 5 тестів, 5 pass, 0 fail.
- `npm test` — 227 тестів, 227 pass, 0 fail (21 файл; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- `setupCompletion()` у `src/utils/completion.js` досі вішає власний `keypress`-слухач на `process.stdin`; основний CLI його не викликає.
- У тестовій БД лишились старі синтетичні категорії з попередніх прогонів; поточні тести не збільшують їх кількість.
- Пріоритет 3, п. 14–…: надійність історії, межі сервіс/команди тощо.

## Next task

Пріоритет 3, п. 14 — переглянути `src/utils/history.js`: синхронний I/O, відсутній/недоступний каталог, пошкоджений файл, максимальний розмір, паралельні записи, тихе ігнорування помилок. Зберегти формат і ліміт, не додавати таблицю БД.

## Last completed step

`npm test` → 227/227 pass після заміни застарілого root `index.js` на сумісну обгортку над `src/index.js`.
