# Agent Progress

## Current task

Пріоритет 2, п. 11 (AGENT_TASKS.md) — provider і конфігурація БД.

## Status

done

## Files changed

- `prisma/schema.prisma` — не змінювався; джерело істини: провайдер `postgresql` (підтверджено звіркою).
- `src/lib/config.js` — новий `validateDatabaseUrl(value)`: перевіряє наявність, синтаксис `URL`, протокол `postgresql:`/`postgres:` і наявність хоста й імені бази. Повідомлення помилок не містять самого URL чи облікових даних. Викликається в `initConfig()` після `validateEnv(['DATABASE_URL'])`, тобто помилка виникає на старті.
- `tests/run.js` — `configureTestDatabase()` тепер перевіряє `TEST_DATABASE_URL` через той самий `validateDatabaseUrl`, перед тим як застосувати обмеження localhost/test-бази; префікс помилки замінюється на `TEST_DATABASE_URL`.
- `package.json` — опис виправлено з «db sqlite prisma» на «PostgreSQL and Prisma» (`main`/скрипти не змінено).
- `.env.example` — додано коментар про провайдер `postgresql` і прийнятні форми URL. Самі значення не змінено.
- `README.md` — задокументовано, що схема використовує `postgresql`, порожний/пошкоджений/не-postgres `DATABASE_URL` дає чітку помилку без друку секретів, SQLite не використовується.
- `tests/lib/config.test.js` — нові тести `validateDatabaseUrl`: `postgresql://` і `postgres://`, відсутнє/порожнє значення, пошкоджений URL із секретом у рядку, чужий провайдер (`mysql://`), відсутній хост/ім'я бази (перевірка, що секрет не потрапляє в повідомлення).

Реальний `.env` не змінювався.

Попередні виконані етапи:
- Пріоритет 2, п. 10 — server-side count/groupBy у статистиці (коміт `e340a23`).
- Пріоритет 2, п. 9 — race-safe мутації (`01c89b3`).
- Пріоритет 2, п. 8 — централізація shutdown (`39ff477`).
- Пріоритет 1, п. 6 — колізії аліасів (`78a73e9`).
- Пріоритет 1, п. 5 — валідація й санітизація помилок (`3d9bb59`).
- Пріоритет 1, п. 4 — спільний readline-контролер (`4e6d016`).
- Пріоритет 0 та Docker-БД — `cd2c5d0`, `eca4f4a`, `a0f0e37`.

## Tests executed

- `npm run test:file -- tests/lib/config.test.js` — 27 тестів, 27 pass, 0 fail.
- `npm test` — 213 тестів, 213 pass, 0 fail (20 файлів; інтеграційні тести на `consoleapp_test`).

## Unresolved issues

- Root `index.js` (`package.json.main`) досі містить застарілу реалізацію з окремим `PrismaClient` — окрема задача п. 13; `npm start` використовує `src/index.js`.
- `setupCompletion()` у `src/utils/completion.js` досі вішає власний `keypress`-слухач на `process.stdin`; основний CLI його не викликає.
- Пріоритет 2, п. 12: `src/lib/config.js` досі робить `Object.assign(process.env, env)` — файлові значення перезаписують зовнішні змінні оточення; це буде розглянуто в наступній задачі.
- У тестовій БД лишились старі синтетичні категорії з попередніх прогонів; поточні тести не збільшують їх кількість.

## Next task

Пріоритет 2, п. 12 — перевірити custom `.env` парсер: котирування, `=` у значеннях, пробіли, порожні значення, коментарі, пошкоджені рядки та пріоритет process env над файлом. Визначити й протестувати пріоритет, не перезаписувати зовнішні змінні неочікувано, не друкувати секрети.

## Last completed step

`npm test` → 213/213 pass після узгодження provider/config і додавання валідації `DATABASE_URL` без витоку секретів.
