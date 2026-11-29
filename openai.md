Оце вже важлива знахідка. Попередній бенчмарк Drizzle фактично вимірював повторне використання idempotency-записів, а не виконання реальних переказів.

Наслідок: результати smoke3 до виправлення непридатні для порівняння A/B/C. Особливо якщо posted=0 — це означає, що нові перекази не проходили через повний фінансовий pipeline.

Після виправлення треба перевірити:
1. Очищення: видаляються лише записи конкретного benchmark run за idempotency_key LIKE 'bench:%'.
2. Унікальність: кожна ітерація отримує новий idempotency_key, повтори не маскуються під нові перекази.
3. Posted: кількість реально проведених переказів відповідає кількості успішних ітерацій.
4. Фінансові інваріанти: сума дебетів дорівнює сумі кредитів, баланс не порушений, немає подвійних списань.
5. Однакові умови: однакові VUs, seed, wallets, суми, тривалість і конфігурація для A/B/C.
Окремо зафіксуй: posted=0 має автоматично провалювати benchmark, а не просто виводити попередження.

# Термінові зауваження після ревізії A/B/C benchmark (2026-11-29)

Не запускати повну матрицю, поки не виправлені пункти P0. Попередній `load:100k` не перезапускати, пороги не послаблювати.

## P0 — ізоляція connection pools

У `benchmarks/run.ts` функція `createVariants()` створює всі три варіанти одночасно, а `close()` викликається лише у фінальному `finally`. Кожен варіант має власний пул з `poolMax=80`. Це підтверджують діагностичні звіти:

- Drizzle: до 81 idle connection.
- Bun.sql: до 161 idle connection.
- Optimized Bun.sql: до 240 idle connection.

Отже, Drizzle тестується з одним пулом, Bun.sql — з двома, optimized — з трьома. Це різні умови й нечесне A/B/C-порівняння.

Виправити lifecycle: створювати тільки той variant, який зараз тестується; після його раунду закривати його пул і чекати завершення закриття до запуску наступного variant. Перевіряти повернення кількості PostgreSQL connections до базового рівня. Не тримати невикористані пули відкритими. Admin connection враховувати окремо.

## P0 — не вбивати всі Bun-процеси

У команді запуску smoke4 зафіксовано:

`Stop-Process -Name bun -Force`

Це вбиває не лише попередній benchmark, а всі процеси `bun.exe`, включно з API gateway та іншими локальними сервісами. Заборонено використовувати глобальне завершення за назвою процесу. Зберігати PID конкретного benchmark-процесу, перевіряти його CommandLine і завершувати тільки цей PID. Перед тестом перевіряти, що потрібні API/worker-процеси залишилися активними.

## P0 — закривати Redis connection після benchmark

Після генерації `artifacts/benchmarks-smoke4/summary.json` процес benchmark PID 6520 продовжував працювати. У нього залишалося Established TCP-з'єднання з `127.0.0.1:6379`.

Причина в коді: variants викликають `invalidateWallet()`; ця функція через `getRedis()` створює Redis client. Поточний `finally` у `benchmarks/run.ts` закриває SQL-пули та admin SQL client, але не викликає `closeRedis()`. Функція `closeRedis` вже експортується з `@lab/accounts`.

Додати гарантоване закриття Redis у `finally`, незалежно від успіху/помилки benchmark. Перевірити, що процес завершується сам після запису summary, без примусового kill. Не маскувати витік глобальним `Stop-Process`.

## P0 — однакова бізнес-семантика для трьох варіантів

Це зараз не чисте порівняння Drizzle проти Bun.sql:

- Drizzle викликає реальний `submitTransfer()`: `positiveMinor`, `makeCorrelationId`, `newId("trx")`, `lockWalletsInOrder`, `postDoubleEntry`, `adjustBalance`, штатний outbox event.
- Bun.sql та optimized Bun.sql вручну відтворюють transfer logic, використовують переданий `btr_` ID, власні SQL-запити, ручне оновлення balances і власне формування event payload.
- Optimized Bun.sql додатково змінює кількість SQL round trips через CTE та об'єднані записи.

Перед порівнянням довести еквівалентність усіх бізнес-правил, транзакційних меж, блокувань, idempotency race handling, ledger postings, balances, outbox payload та Redis invalidation. Перевірити позитивність amount, currency, account status, insufficient funds, self-transfer і rollback. Якщо реалізації навмисно різні, називати це порівнянням трьох реалізацій transfer pipeline, а не чистим benchmark драйверів/ORM.

Окремо: у Drizzle monkey-patch-иться `db.transaction` та `reserved.unsafe`. Перевірити, що instrumentation не змінює transaction semantics: один BEGIN/COMMIT на успішну операцію, ROLLBACK при помилці, жодних витоків reserved connection.

## P1 — виправити достовірність метрик

1. `DiagnosticsSampler.waiting` зараз рахує PostgreSQL backend-и зі `state='active' AND wait_event_type IS NOT NULL`. Це не кількість клієнтів, які чекають на вільний слот у Bun/postgres.js pool. Перейменувати на DB wait events або вимірювати реальну pool queue окремо. `reserve()` latency залишити окремою метрикою.
2. `pg_stat_statements` сумується глобально. У цю суму потрапляють запити самого sampler-а (`pg_stat_activity`, `pg_stat_statements`), admin connection, health checks та інші сервіси. Тому `dbExecutionMsPerOp` зараз не можна трактувати як чистий час SQL benchmark-операції. Ізолювати benchmark user/database та відфільтрувати статистику за dbid/userid/queryid; або чесно перейменувати метрику на system-wide SQL time і не робити з неї висновків про конкретну операцію.
3. `monitorEventLoopDelay` у цьому harness вимірює event loop процесу benchmark, а не API gateway. Не використовувати ці дані як доказ затримок/відсутності затримок HTTP API.
4. Інтервал sampler-а 5000 ms не дає нормального профілю короткому smoke з п'яти операцій. Smoke призначений для перевірки коректності, а не для оцінки latency/throughput. У повній матриці забезпечити достатню кількість samples і вказувати їх кількість.
5. У `runOperations()` результат `outcome.state` зараз ігнорується: будь-який resolve Promise позначається як `ok: true`. Зберігати state кожної операції; `successful` рахувати тільки для `state === "posted"`. Окремо показувати thrown errors, failed transfers та idempotent responses.
6. `throughputOpsPerSec` зараз рахується від усіх спроб, включно з помилками. Виводити окремо attempted ops/s і successful posted ops/s.

## P1 — ізолювати дані між benchmark runs

`resetDataset()` видаляє всі записи з `idempotency_key LIKE 'bench:%'` і скидає всі `benchwallet_%`. Два одночасні запуски можуть видалити дані один одного або змінити баланси під час тесту.

Додати унікальний runId до idempotency keys та wallet namespace; cleanup/validation мають працювати тільки з поточним runId. Додати advisory lock або інший exclusive run lock і відмовлятися стартувати, якщо інший benchmark уже працює. Не дозволяти паралельні benchmark runs на спільному dataset.

## P1 — посилити фінансові інваріанти

Для кожного run перевіряти одночасно:

- `posted === successful === iterations`;
- `failed === 0`, thrown errors === 0, idempotent responses === 0;
- кількість унікальних idempotency keys дорівнює iterations;
- ledger entries: рівно 2 на posted transfer;
- ledger postings: рівно 1 на posted transfer;
- debit total === credit total === expected movement;
- posted outbox events === posted transfers;
- загальна сума balances не змінилася, negative balances === 0;
- усі observations мають state `posted`.

Будь-яка невідповідність має робити run invalid і повертати non-zero exit code. Не достатньо перевіряти тільки те, що SQL-запити не кинули exception.

## Що означають наявні результати

- `benchmarks-smoke3`: Drizzle має successful=5, але posted=0. Цей результат невалідний і не може входити до порівняння.
- `benchmarks-smoke4`: усі три варіанти мають posted=5, але це лише 5 операцій при concurrency=1. p95 тут фактично близький до максимуму вибірки; висновки про продуктивність робити не можна.
- У JSON `benchmarks-smoke4/summary.json` немає поля `postedMatchesIterations`, хоча поточний `benchmarks/run.ts` уже формує його. Перевірити, чи artifact створений саме поточною версією коду; після фінального виправлення перезапустити smoke з новим output directory, не перезаписувати старі докази.

## Межі поточного етапу

Поточний harness напряму викликає DB variants. Він не вимірює повний HTTP шлях через API gateway, не порівнює одну API replica з трьома і поки не перевіряє PgBouncer/Nginx. У поточному `docker-compose.yml` PgBouncer та Nginx відсутні.

Послідовність після виправлення harness:
1. A/B/C на одному активному DB pool за раз, без PgBouncer, із валідними invariants.
2. Той самий сценарій через PgBouncer; однакові pool limits і чітко задокументований pooling mode.
3. Окремий HTTP benchmark: один API instance проти трьох за Nginx, з тим самим PostgreSQL/PgBouncer і тим самим k6 profile.
4. Не змінювати одночасно драйвер, SQL, pool size, PgBouncer mode та кількість API replicas. Один фактор за один експеримент.

Для кожного повного run записувати git commit SHA, Bun version, конфігурацію pool, concurrency, mode, iterations, warmup, runId, DB/container resource limits і повний invariant report. Не робити висновків за smoke-вибіркою.


Не дозволяй запускати повну матрицю, поки не виконані такі умови:
1. Lifecycle пулів: тільки один A/B/C variant активний одночасно. Після кожного раунду його PostgreSQL pool закритий, кількість з'єднань повернулася до базового рівня.
2. Redis cleanup: benchmark завершується самостійно. Не залишається відкритого Redis-з'єднання та процесу Bun.
3. Без глобального kill: заборонено Stop-Process -Name bun -Force.
4. Еквівалентність реалізацій: Drizzle і Bun.sql повинні виконувати однакові бізнес-операції, транзакції, блокування, ledger та outbox. Інакше це порівняння різних реалізацій, а не драйверів.
5. Метрики: окремо вимірювати pool acquisition, SQL round-trip, transaction duration і application processing. Не називати pg_stat_activity waiting чергою пулу.
Щодо матриці 1/10/50/100/200:
- Controlled і max — окремі результати.
- Warmup не включати в статистику.
- Два rotation rounds — порядок варіантів міняти між раундами, щоб зменшити вплив прогріву та накопиченого навантаження.
- Порівнювати p50/p95/p99, posted ops/s, помилки, CPU, RAM і кількість DB connections.
- Для кожного результату зберігати конфігурацію та git commit SHA.
Моя оцінка: smoke4 можна використовувати як перевірку коректності, але не як доказ продуктивності. Попередні зауваження з openai.md залишаються актуальними, доки агент не підтвердить їх виправлення конкретними результатами. load:100k правильно залишити недоторканим.

# Ревізія matrix1 під час виконання (2026-11-29)

Перевірено без зупинки або зміни benchmark-процесу. На момент перевірки:
- PID benchmark: 12264, CommandLine відповідає саме `benchmarks/run.ts` з параметрами matrix1.
- Створено 5 із 60 cell reports; процес продовжував працювати.
- У всіх 5 наявних звітах: operationsAttempted=500, postedResponses=500, thrownErrors=0, failedTransfers=0, idempotentResponses=0, invariants.ok=true, poolIsolation.isolated=true.
- Після завершення кожного variant pool повертається до baseline 80 backend connections.
- Redis TCP connections на момент перевірки відсутні.
- Усі звіти містять commit SHA `dc3e51d56bc819f8fce39ff9989254df0d05f3f2` і Bun 1.4.4.
- Не зупиняти matrix1 і не змінювати harness під час її виконання. Поточні результати — проміжні, не підсумкові.

## Зауваження до інтерпретації matrix1

### P1 — режим controlled не є сталим offered-load

У `runOperations()` кожен worker бере наступний opIndex лише після завершення попередньої операції. Потім він чекає до `start + opIndex * (1000 / rate)`. Це paced/closed-loop генерація з верхньою межею rate, а не незалежний open-loop arrival scheduler.

Фактичний controlled c=1 rate=20 на наявних звітах:
- Drizzle round 0: 6.94 posted ops/s, p95=391.7ms.
- Bun.sql round 0: 13.42 posted ops/s, p95=172.7ms.
- Optimized round 0: 18.82 posted ops/s, p95=123.3ms.
- Bun.sql round 1: 15.87 posted ops/s, p95=124.2ms.
- Optimized round 1: 18.47 posted ops/s, p95=89.7ms.

Це лише попередні c=1 дані. Вони показують, що при latency вище 50ms генератор не підтримує 20 arrivals/s. Не називати цей режим constant-arrival/open-loop. Або перейменувати його на paced closed-loop, або в окремому наступному експерименті реалізувати open-loop scheduler з обліком scheduledAt, startedAt, queueDelay, missed/deferred arrivals та active concurrency. Не змінювати поточний harness, поки matrix1 працює.

### P1 — sampler сам створює помітне навантаження

`DiagnosticsSampler.take()` послідовно запускає окремі `docker exec ... psql` для activity, lock waits, blocked locks, deadlocks і pg_stat_statements, а також `docker stats`. Це 5 окремих psql процесів + docker stats на кожен sample. При `sampleIntervalMs=1000` наступний sample пропускається, якщо попередній ще виконується (`busy`).

У фактичних JSON sample timestamps відрізняються на кілька секунд, а не на 1 секунду. Отже, sampleIntervalMs — це бажаний інтервал, не фактична частота. Такий sampler може додавати шум і конкурувати з benchmark за Docker/DB ресурси.

Після matrix1:
- об'єднати всі SQL diagnostics в один psql-виклик;
- окремо вимірювати й записувати sampleDurationMs та реальний інтервал між samples;
- не створювати новий Docker CLI процес на кожну метрику, якщо це можна зібрати одним викликом;
- оцінити overhead sampler окремим контрольним запуском або порівняти з вимкненим sampler.
Не відкидати поточні результати, але явно позначити instrumentation overhead як обмеження.

### P1 — 80 постійних PostgreSQL backend connections

У всіх перевірених звітах:
- baselineBackends=80;
- backendsBeforeVariant=160;
- maxIdleConnections=160;
- після close повертається 80.

Поточний `pg_stat_activity` показав 80 idle client backends з application_name `postgres.js`, окремо від benchmark connection. Це постійний пул іншого процесу/сервісу. Відносне A/B/C порівняння має однаковий фон, але це не чистий DB baseline. До PgBouncer/HTTP етапу визначити, який саме процес утримує ці 80 з'єднань, і зафіксувати його. Не завершувати цей процес під час matrix1.

### P2 — межі equivalence.test.ts

21/21 pass — корисна перевірка базових сценаріїв, але не повний доказ однакової поведінки:
- idempotency test послідовний, не перевіряє конкурентну гонку однакового ключа;
- тест дозволяє Drizzle повернути state `posted`, а Bun.sql — `idempotent`; це різне представлення результату в harness, хоч обидва не створюють дубль;
- немає конкурентного тесту двох протилежно спрямованих переказів між тими самими wallets для перевірки однакового lock ordering/deadlock behavior.

Після matrix1 додати concurrency tests: однаковий idempotency key з паралельних викликів; паралельні A→B та B→A; перевірка одного transfer, рівно двох ledger entries, одного posting, одного outbox event і незміненого загального балансу. Не запускати їх паралельно з matrix1 на спільному dataset.

## Попередні цифри c=1 — не висновок

Поточні значення не є фінальним порівнянням: мало cell reports, лише concurrency=1, а instrumentation має overhead. Не змінювати драйвер, SQL, pool size або Docker/Postgres limits за цими п'ятьма звітами. Дочекатися всіх 60 cells, перевірити кожен invariant і pool isolation, після чого агрегувати дві ротації окремо для кожного mode/concurrency.

# Pool architecture review — 2026-11-29 15:27:42 +02:00

## Короткий висновок

Так, API gateway можна і бажано привести до одного PostgreSQL runtime pool — Bun.SQL. Але зараз просто видалити postgres.js pool не можна: API досі виконує частину CRUD/read/setup операцій через Drizzle. Потрібен повний аудит і перенесення цих call sites на Bun.SQL перед видаленням другого pool.

## Чому в одному API процесі створюються два pools

1. packages/transfers/src/sql-runtime.ts створює transferSql = new Bun.SQL(...). Це hot transfer path.
2. packages/database/src/client.ts створює sqlClient = postgres(...) з max: LAB_DB_POOL_MAX, а потім db = drizzle(sqlClient, { schema }).
3. packages/database/src/index.ts re-export-ить ./client. Імпорт runtime exports з @lab/database ініціалізує цей postgres.js client.
4. API імпортує обидва шляхи, тому в одному процесі існують два незалежні пули, кожен зі своїм max.

Це не один спільний пул із двома API. Bun.SQL та postgres.js — різні клієнти/пули. Їх не можна вважати одним пулом або ділити між ними один connection slot.

## Де API досі залежить від Drizzle/postgres.js

Перевірені runtime call sites:

- apps/api-gateway/src/index.ts: імпортує sqlClient для /ready та закриття в closeApi().
- packages/accounts/src/index.ts: createAccount, getAccount, getWallet, createFixtureWallets використовують Drizzle Database/defaultDb. API викликає createAccount/getAccount/getWalletCached/createFixtureWallets.
- packages/ledger/src/index.ts: getPosting і getWalletEntries використовують Drizzle defaultDb; API експонує обидва read endpoints.
- packages/transfers/src/index.ts: getTransfer і listTransfers використовують Drizzle defaultDb; API експонує ці endpoints. Важливо: імпорт root module @lab/transfers також імпортує Drizzle dependencies та @lab/database, навіть коли API викликає Bun.SQL submitTransfer.
- packages/outbox/src/index.ts: Drizzle-based outbox helpers використовуються при створенні account та в outbox-relay.
- apps/outbox-relay/src/index.ts: окремий процес, Drizzle/postgres.js потрібен для claim/mark published/failed.
- apps/analytics-worker/src/index.ts: імпортує closeDatabase; rebuild path використовує Drizzle. Це окремий процес, не другий pool усередині API.

Отже, другий pool у API не є випадковим зайвим import: він обслуговує чинні account/read/ledger/transfer/setup операції, а не лише міграції.

## Рекомендована цільова архітектура

Для API gateway:
- Один Bun.SQL pool.
- Перенести account create/read, wallet read, ledger read, transfer read/list, fixture setup і readiness query на Bun.SQL.
- Перевести @lab/accounts, @lab/ledger, @lab/transfers runtime API на Bun.SQL або розділити модулі так, щоб API не імпортував Drizzle runtime entrypoints.
- Винести Drizzle schema/types та drizzle-kit migrations у модулі, які не створюють postgres.js runtime client при імпорті.
- Після міграції прибрати sqlClient з API, postgres/Drizzle runtime imports із API dependency graph та sqlClient.end() із closeApi().
- closeApi() має закривати єдиний Bun.SQL pool і Redis та інші ресурси API.

Для інших процесів:
- Outbox relay може поки залишатися на одному postgres.js/Drizzle pool у своєму процесі.
- Analytics/rebuild може мати власний postgres.js pool у своєму процесі.
- Seed/migrations можуть використовувати окреме короткоживуче з'єднання, яке гарантовано закривається після виконання.
- Connection budget рахувати окремо по процесах та репліках. Мета «один pool» означає один PostgreSQL pool на API process, а не один глобальний pool на весь distributed system.

Альтернатива — залишити postgres.js як єдиний API pool і переписати transfer hot path на нього. Це суперечить поточному напрямку оптимізації Bun.SQL і потребує окремого benchmark; не робити цього без вимірювань.

## Окремий lifecycle defect у Bun.SQL transfer path

У packages/transfers/src/sql-runtime.ts після COMMIT виконується invalidateWallet(source) та invalidateWallet(destination), а reserved.release() викликається лише в зовнішньому finally. Отже, reserved PostgreSQL connection утримується під час Redis invalidation.

Потрібно звільняти reserved connection одразу після завершення COMMIT/ROLLBACK і до Redis invalidation. Це окремий контрольований фікс; не поєднувати його з pool-size чи SQL query changes в одному експерименті.

## Послідовність робіт для агента

1. Не видаляти postgres.js pool зараз.
2. Додати явний inventory усіх API runtime SQL call sites, з тестами для кожного endpoint.
3. Перенести account/read/ledger/transfer/setup/ready операції на Bun.SQL. Зберегти SQL semantics, error mapping, transactions, cache behavior та response contracts.
4. Розділити runtime modules від schema/type/migration modules, щоб простий import schema не ініціалізував postgres.js pool.
5. Переконатися, що API process створює рівно один PostgreSQL pool. Перевірити через instrumentation та pg_stat_activity/application_name, не лише grep.
6. Окремо виправити connection lease: release до Redis invalidation.
7. Run typecheck, lint, unit, integration, endpoint E2E, concurrency/idempotency tests.
8. Fresh smoke, потім контрольований 100k лише після проходження гейтів. Порівняти однаковий commit/config і перевірити p50/p95/p99, throughput, pool acquire, pool lease, transaction та Redis.
9. Не міняти max pool size, PgBouncer, API replicas або Postgres limits у тому самому експерименті.
10. Не робити commit/merge/push без окремого дозволу.

## Таймінг і межі доказів

Час фіксації цього аудиту: 2026-11-29 15:27:42, часовий пояс Europe/Kyiv (UTC+02:00).

Це статичний аудит поточного коду та імпортів, а не новий performance run. Він доводить наявність двох незалежних pool constructors у runtime dependency graph API та конкретні Drizzle call sites. Він не доводить, що саме подвійний pool є root cause p95=3150ms. Так само попередня метрика pool_acquire сама по собі не розрізняє чергу в пулі й connection establishment.
