# Agent Progress — `dev-bun`

## Current task

Нова локальна лабораторія розподілених систем на TypeScript + Bun (гілка `dev-bun`).
Legacy CLI на `main` не змінювався; злиття та push не виконувались.

## Status

В архітектурі реалізовано API, транзакційне ядро, outbox → Kafka, DynamoDB-проєкції,
SSE- stream, метрики, інтеграційні та fault/recovery тести, профілі навантаження й
документацію. Початковий `load:100k` (Drizzle): 100000 спроб, 0 помилок, `p95=5954ms`.
Після переходу на Bun.sql офіційний профіль перезапущено без змін: 100000/100000 успішних,
0 errors/timeouts, RPS 135.11 (було 51.68), `p95=3149.6ms` — поріг `<2000ms` все ще не пройдено.
A/B/C-матриця завершена: 60/60 валідних клітинок.
Drizzle прибрано з runtime-шляху фінансових транзакцій; `submitTransfer` тепер
використовує параметризований Bun.sql (консолідовані ledger/outbox запити), а Drizzle
залишено для схем, міграцій і read models. PgBouncer-матриця завершена: 60/60 валідних
клітинок, 30000/30000 posted, `cl_waiting=0`/`maxwait=0` у всіх клітинках. PgBouncer сам
не виправив p95 і погіршив `max c=100` для всіх варіантів. Фінальна матриця Nginx + 3
API-репліки + PgBouncer завершена: 20/20 валідних клітинок, 10000/10000 posted,
`cl_waiting=0`/`maxwait=0` у всіх клітинках. Підсумок: `artifacts/FINAL_COMPARISON.md`.
Інструментацію пулу Bun.sql додано (`lab_db_connection_wait_seconds`, stage `pool_acquire`).
Гейти після неї: typecheck/lint pass, equivalence 21/21, integration core 5/5, smoke 100/100.
Коміти створено локально на `dev-bun`; злиття в `main` і push не виконувались.

## Files changed

- `package.json`, `bun.lock`, `bunfig.toml`, `tsconfig.json`, `biome.json` — Bun workspace, pinned dependencies, strict TS, test coverage.
- `docker-compose.yml`, `infra/prometheus/`, `infra/grafana/`, `infra/pgbouncer/`, `infra/nginx/` — Postgres, Redis, Kafka KRaft, DynamoDB Local, Prometheus, Grafana, PgBouncer, Nginx, k6 profile.
- `packages/config`, `packages/shared`, `packages/contracts`, `packages/observability`, `packages/database`, `packages/messaging`, `packages/accounts`, `packages/ledger`, `packages/transfers`, `packages/outbox`, `packages/analytics` — core services. `packages/transfers/src/sql-runtime.ts` is the Bun.sql write path; `submitTransferDrizzle` remains for benchmark comparison only.
- `packages/database/src/bun-client.ts` — lazy singleton Bun.SQL pool for the API process (`application_name=lab_api_bun`). Drizzle runtime code is exposed through separate subpaths (`@lab/accounts/drizzle`, `@lab/ledger/drizzle`, `@lab/transfers/drizzle`, `@lab/database/dynamodb`) so API imports do not initialize postgres.js.
- `apps/api-gateway`, `apps/outbox-relay`, `apps/analytics-worker`, `apps/notification-stream`, `apps/load-generator` — runtime processes and load/fan-out tooling.
- `load/k6/transfers.js` — k6 profiles with machine-readable `handleSummary()` JSON.
- `benchmarks/` — A/B/C harness with acquire/RTT/SQL/tx timing, Postgres diagnostics, PgBouncer stats,
  invariant gates, plus `http` variant and `run-pgbouncer.ts` wrapper. `apps/api-gateway/src/pgbouncer-replica.ts`
  runs an API replica pointed at PgBouncer.
- `tests/unit/`, `tests/integration/transfer.test.ts`, `tests/integration/fault-recovery.test.ts` — unit, transactional, and failure-path tests.
- `docs/architecture/`, `docs/runbooks/`, `docs/adr/` — architecture, operations, decisions.
- `.env.example` — safe local defaults; `.env` was not modified.
- `package-lock.json` — staged for removal; Bun lockfile is authoritative.

## Key invariants

- Money is integer minor units (`bigint`); no floating-point amounts.
- PostgreSQL is authoritative; Redis fails open; DynamoDB projections are disposable.
- Transfer + double-entry postings + outbox event commit in one transaction.
- Idempotency keys prevent duplicate transfers/ledger entries.
- Kafka is at-least-once; consumers are idempotent; no exactly-once claim.
- Load wrapper accepts only local URLs and fails on broken thresholds.
- Benchmark validity gate: `posted === successful === iterations`; debit/credit/outbox/balances
  must reconcile; any violation sets a non-zero exit code and invalidates the run.

## Tests executed

- `bun run typecheck` — pass.
- `bun run lint` — pass.
- `bun run test` — 15 pass, 0 fail (unit).
- `bun run test:integration` — 4 transactional + 5 fault/recovery tests pass.
- `bun run db:migrate` — pass (Postgres migrations + DynamoDB tables).
- `bun run load:smoke` — 100/100 iterations after the Bun.sql runtime switch, all thresholds passed,
  report in `artifacts/load/smoke-2026-11-29T10-38-58-666Z.json`.
- `bun test benchmarks/equivalence.test.ts --timeout=120000` — 21/21 pass after runtime switch.
- `bun run test:integration` — 12/12 pass after runtime switch (API + relay + analytics running).
- `bun run test:integration:core` — 5/5 pass after adding concurrent duplicate-idempotency test:
  exactly one transfer, one posting, two entries, one posted outbox event and one debit of 100.
- `artifacts/benchmarks-pgbouncer/REPORT.md` — 60/60 valid cells, 30000/30000 posted,
  `cl_waiting=0` and `maxwait=0` in every cell.
- `artifacts/benchmarks-http-single/REPORT.md` — one-replica HTTP control, 4/4 valid cells.
- `artifacts/benchmarks-http-nginx3-final/REPORT.md` — 20/20 valid cells, 10000/10000 posted,
  PgBouncer queue captured and zero in every cell.
- `artifacts/FINAL_COMPARISON.md` — consolidated gates, headline medians and final decision across
  all four stages.
- `bun run load:stream --clients 8 --events 10` — fan-out and cursor replay pass.
- `bun run load:100k` — 100000 attempts, 0 errors/timeouts, p50 `3492ms`, p95 `5954ms`,
  p99 `8228ms`; threshold `p(95)<2000` failed. Report: `artifacts/load/100k-2026-11-29T08-16-48-988Z.json`.
  Not rerun until the latency source is explained.
- `artifacts/sample-diagnostics.ps1` — Postgres/API sampler; `db_pool_wait` hook proved invalid
  (`count=0`), so `benchmarks/` now measures `reserve()` explicitly.

## Unresolved issues

- DynamoDB Local runs in memory by design; projections rebuild after restart.
- One network EOF in the 10k diagnostic probe (`artifacts/load/diag-pool80-1.json`) remains open.
- One historical deadlock at 11:28:55 UTC was in outbox-relay vs benchmark cleanup, not the
  financial write path; cleanup now retries deadlocks and the final HTTP matrix had zero deltas.
- PostgreSQL replicas are not added because the workload is write/lock bound.

## A/B/C measurement: proximate bottleneck identified, root cause not proven

`artifacts/benchmarks-matrix1/summary.json` contains 60 valid cells: 3 variants × 2 modes ×
5 concurrency levels × 2 rotated rounds. All had zero errors and `invariants.ok=true`.
Full report: `artifacts/benchmarks-matrix1/REPORT.md`.

- Direct Drizzle production path at `max c=200` produced `p95=5918ms` / `8482ms`, matching the
  failed `load:100k` `p95=5954ms`. Median p95 across rounds was `7199.8ms`.
- The same cells had pool acquisition `p95=4266ms` / `6113ms` and mean `2314ms` / `3081ms`
  with only 80 pooled connections for 200 workers. This is the dominant client-side queue.
- System-wide PostgreSQL SQL time was only `18.2ms` / `22.4ms` per posted transfer. DB CPU was
  `0.2%` / `12.2%`; lock waits, blocked locks and deadlocks were all zero. PostgreSQL execution
  and row-lock contention are not the cause.
- `sqlRoundTripMs` is a summed instrumentation upper bound (parallel/nested statements can be
  counted more than once), but transaction duration still grew to `1596ms` / `2014ms`.
- Bun.sql variants at `max c=200` reached median p95 `1969ms` (plain) and `2009ms` (optimized),
  with `156` and `132` posted ops/s versus Drizzle's `39`. At `max c=100`, optimized reached
  `250` posted ops/s with p95 `539ms` versus Drizzle `64` ops/s and p95 `2474ms`.
- Controlled mode (rate=20/s) already showed the same ordering: optimized p95 `72–107ms`,
  plain `149–212ms`, Drizzle `225–546ms`.
- Measured proximate bottleneck: the Drizzle/postgres.js path under high concurrency showed
  pool acquisition plus client-visible statement round-trips. This overlaps the failed
  `load:100k` p95; PgBouncer and HTTP fan-out stages did not reveal a deeper proven root cause.
- PostgreSQL execution did not dominate in these samples, but `pg_stat_statements` is
  system-wide and the sampler captured only 1–2 points in short high-concurrency cells.
  Driver/pool orchestration, result mapping, event-loop/WSL networking and Docker limits
  remain outside the proven boundary of these experiments.
- Drizzle was removed from the financial transaction runtime path; Bun.sql handles
  transfers/ledger/outbox, while schema and migrations remain a separate tool. The switch was
  gated by equivalence, integration, concurrent duplicate-idempotency and smoke-load tests.
- Final write path: consolidated Bun.sql (`packages/transfers/src/sql-runtime.ts`). It had the
  lowest or tied-lowest p95 at `max c=100` in both direct and PgBouncer stages, the best
  PgBouncer throughput at `max c=200` (`131.5` ops/s), and the real HTTP stage passed all
  correctness and isolation gates. Plain Bun.sql had the best direct `max c=200` throughput
  (`155.8` ops/s), so the choice was based on the full matrix rather than p95 alone.

## Benchmark gates (verified on `smoke5`)

- `benchmarks/equivalence.test.ts`: 21/21 pass. Proves identical success, idempotency,
  self-transfer, insufficient-funds, currency, account-status and rollback behavior.
- Only one variant pool is active at a time; each is closed before the next variant starts.
  `backendsAfterClose === baselineBackends` (80/80) for all three variants.
- `closeRedis()` runs in `finally`; the benchmark process exits by itself with no open
  Redis connection. No global `Stop-Process -Name bun` is used.
- `posted === successful === iterations`, zero thrown errors, zero failed transfers,
  zero idempotent responses in the measured run; violations set non-zero exit code.
- Metrics separated: `acquireMs` (pool reserve), `sqlRoundTripMs`, `transactionMs`,
  `appProcessingMs`. `pg_stat_activity` waiting is reported as `maxDbWaitEvents`, never as
  pool queue. `pg_stat_statements` is reported as system-wide SQL time, not per-operation DB time.
- Each report stores git commit SHA, Bun version, runId, pool limits and full configuration.

## API runtime now uses exactly one Bun.SQL pool (verified)

- One API process now owns one PostgreSQL pool: the lazy singleton in
  `packages/database/src/bun-client.ts`, capped by `LAB_DB_POOL_MAX=80` and tagged with
  `application_name=lab_api_bun`. Outbox relay, analytics/rebuild and other services keep
  their own postgres.js pools; "one pool" means one pool per API process.
- API runtime call sites migrated to Bun.SQL: account create/read, wallet read, ledger reads,
  transfer read/list, `/load/setup`, and `/ready`. Drizzle comparator code moved behind
  `@lab/accounts/drizzle`, `@lab/ledger/drizzle`, `@lab/transfers/drizzle`; analytics now
  imports `@lab/database/dynamodb` instead of the root package. The API no longer imports
  `@lab/database` root, `sqlClient`, `drizzle-orm`, or `postgres(...)`.
- Static proof: `bun build apps/api-gateway/src/index.ts --target=bun --bundle` contains one
  `new Bun.SQL(...)` and no `postgres(` or `drizzle(` constructor.
- Runtime proof: the restarted 3101 replica (PID 10612) held 80 established host TCP
  connections to PostgreSQL, while `pg_stat_activity` showed 80 `lab_api_bun` client backends
  for it and 80 unnamed backends for the older 3000 replica. No API-owned postgres.js backend
  was present.
- Gates after the refactor: typecheck pass, lint pass, unit 15/15, integration core 5/5,
  equivalence 21/21, manual endpoint check pass for health/ready/metrics/accounts/wallets/
  transfers/ledger/analytics/load-setup, and `load:smoke` 100/100 with all thresholds passed
  (`artifacts/load/smoke-2026-11-29T13-47-46-539Z.json`). The first smoke attempt exposed a
  fixture-insert placeholder mismatch; it was fixed before the passing rerun.

## Next task

The full A/B/C → PgBouncer → Nginx + 3 API sequence is complete, and the official `load:100k`
has been rerun once on the final Bun.sql runtime with unchanged thresholds. Residual p95 is
`3149.6ms`; no `load:100k` rerun has been attempted after the one-pool refactor. The separate
connection-lease defect (reserved connection held during Redis invalidation) is still open and
must be changed in its own controlled experiment, not mixed with pool size or query changes.
The outbox relay backlog remains a separate candidate (pending rows ~73783, publish ~63.6/s
vs write ~135/s, Kafka lag ~11k). Do not weaken profiles or thresholds. Keep `dev-bun` local:
no merge into `main`, no push, and no commit without an explicit request.
