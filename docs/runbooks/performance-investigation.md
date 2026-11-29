# Performance investigation: `p95=5954ms` on `load:100k`

## Symptom

`bun run load:100k` performed exactly 100000 attempts with zero errors/timeouts, but failed
`p(95)<2000` with `p95=5954ms`. The run must not be repeated until the latency source is
explained, and thresholds must not be relaxed.

`pg_stat_statements` showed ~1ms for the idempotency `SELECT`, while application stage timing
showed ~1400ms for the same stage. That gap is not proof of driver guilt; it must be split into
pool acquisition, query round-trip, PostgreSQL execution, result processing, event-loop delay,
Docker/WSL limits and lock contention.

## Validity gates

A benchmark result is accepted only if all of these hold:

1. **One variant pool at a time.** Each A/B/C variant is created immediately before its cell
   and closed in `finally`. PostgreSQL backends must return to the baseline before the next
   variant starts.
2. **No leaked Redis client.** `closeRedis()` runs in `finally`; the process must exit by itself.
3. **No global process kill.** Never use `Stop-Process -Name bun -Force`. If a stale benchmark
   must be stopped, verify its `CommandLine` and kill only that PID.
4. **Equivalent business operations.** All variants must satisfy
   `benchmarks/equivalence.test.ts` for success, idempotency, self-transfer, insufficient funds,
   currency mismatch, closed account and rollback.
5. **Separated metrics.** `acquireMs` is pool reservation; `sqlRoundTripMs` is query latency;
   `transactionMs` is transaction duration; `appProcessingMs` is the residual.
   `pg_stat_activity` waiting is `maxDbWaitEvents`, not pool queue. `pg_stat_statements` is
   system-wide SQL time and is not used as per-operation DB execution time.
6. **Financial invariants.** `posted === successful === iterations`, zero thrown errors, zero
   failed transfers, zero idempotent responses, two ledger entries and one posting per posted
   transfer, balanced debit/credit, unchanged total balance, no negative balances, one posted
   outbox event per posted transfer. Any violation sets a non-zero exit code.
7. **Warmup excluded.** Warmup operations are never included in statistics.
8. **Rotation.** Two rounds reverse the variant order to reduce warmup/accumulated-load bias.
9. **Reproducibility.** Every report stores git commit SHA, Bun version, runId, pool limits,
   concurrency, mode, iterations, warmup and full invariant report.

## Current harness

```bash
bun test benchmarks/equivalence.test.ts --timeout=120000

bun run benchmarks/run.ts \
  --variants=drizzle,bunsql,bunsql-optimized \
  --concurrency=1,10,50,100,200 \
  --modes=controlled,max \
  --rounds=2 \
  --iterations=500 \
  --warmup=100 \
  --wallets=8000 \
  --out=artifacts/benchmarks-matrix1 \
  --run-id=matrix1 \
  --sample-interval=1000
```

`controlled` and `max` are reported separately. Warmup is excluded. Each cell uses the same
PostgreSQL instance, dataset size, balances, indexes, isolation, connection limit, hardware and
k6-equivalent concurrency profile.

## Work order

1. **A/B/C, one API, no PgBouncer.** Compare Drizzle production path, direct Bun.sql, and
   consolidated Bun.sql. Identify whether the gap is driver/ORM, pool acquisition, SQL shape or
   host resources.
2. **Add PgBouncer only.** Same API count and same client pool limits. Record pooling mode
   (`transaction` or `session`), prepared-statement settings, `SHOW POOLS`, `SHOW SERVERS`,
   `SHOW CLIENTS`, `cl_waiting`, `maxwait`, and backend counts.
3. **Nginx + 3 API replicas + PgBouncer.** One factor at a time. Compare one API vs three with
   the same PostgreSQL/PgBouncer and the same k6 profile.

PostgreSQL replicas are not part of this investigation: the workload is write/lock bound and
replicas would not shorten a slow transaction on the primary.

## A/B/C findings (`matrix1`)

All 60 cells were valid: zero errors, zero failed/idempotent responses,
`posted === iterations`, `invariants.ok=true`, pool isolation confirmed after each variant.

| Mode | VUs | Drizzle p95 median | Bun.sql p95 median | Optimized p95 median |
|---|---:|---:|---:|---:|
| controlled | 1 | 301 ms | 148 ms | 106 ms |
| controlled | 10 | 535 ms | 202 ms | 237 ms |
| controlled | 50 | 546 ms | 166 ms | 87 ms |
| controlled | 100 | 225 ms | 150 ms | 73 ms |
| controlled | 200 | 330 ms | 213 ms | 77 ms |
| max | 1 | 265 ms | 91 ms | 53 ms |
| max | 10 | 459 ms | 273 ms | 172 ms |
| max | 50 | 1230 ms | 353 ms | 320 ms |
| max | 100 | 2474 ms | 849 ms | 539 ms |
| max | 200 | 7200 ms | 1969 ms | 2009 ms |

Throughput at `max c=100` was `64` posted ops/s for Drizzle, `179` for Bun.sql and `250` for
optimized. At `max c=200` it was `39`, `156` and `132` respectively.

The failed `load:100k` (`p95=5954ms`) is reproduced by the Drizzle path at `max c=200`
(`p95=5918ms` / `8482ms`). In those cells:

- pool acquisition was `2314ms` / `3081ms` mean and `4266ms` / `6113ms` p95 (80 connections,
  200 workers);
- transaction duration was `1596ms` / `2014ms` mean;
- system-wide PostgreSQL SQL time was only `18.2ms` / `22.4ms` per posted transfer;
- DB CPU was `0.2%` / `12.2%`; lock waits, blocked locks and deadlocks were zero.

The measured proximate bottleneck is client-side: pool acquisition plus statement round-trips
through the Drizzle/postgres.js hot path. This does **not** prove the final root cause. PostgreSQL
execution did not dominate in these samples, but `pg_stat_statements` is system-wide and the
sampler captured only 1–2 points in short high-concurrency cells. `sqlRoundTripMs` is a summed
upper bound because nested/parallel statements can be counted more than once; it is not clean
per-statement DB time.

Plain Bun.sql is more stable at `c=200 r=1` (`183` ops/s, `1347ms`) than optimized (`122` ops/s,
`2188ms`). Optimized Bun.sql is a candidate, not a winner; the final write-path choice requires
throughput, correctness and stability across the full matrix, PgBouncer and 3 API stages.

## Runtime switch (done)

Per the explicit work directive, Drizzle was removed from the financial write path:

- `apps/api-gateway/src/index.ts` now calls `submitTransfer` from
  `packages/transfers/src/sql-runtime.ts` (parameterised Bun.sql, one locked wallet query,
  consolidated ledger/outbox statements).
- `submitTransferDrizzle` remains only for the A/B benchmark comparison; Drizzle is still used
  for schema, migrations and read models.
- `closeTransferSql()` closes the runtime pool with the API process.

Gates re-run after the switch: `typecheck`, `lint`, `benchmarks/equivalence.test.ts` (21/21),
`test:integration` (12/12) and `load:smoke` (100/100, thresholds passed). These verify
correctness, not the final latency verdict.

## PgBouncer stage

PgBouncer 1.25.1 runs in Docker with `pool_mode=transaction`, `max_client_conn=1000`,
`default_pool_size=80`, `max_db_connections=80`, SCRAM auth from the checked-in userlist, and
`server_idle_timeout=5s` so idle server backends return to baseline between cells.

```bash
bun run benchmarks/run-pgbouncer.ts \
  --variants=drizzle,bunsql,bunsql-optimized \
  --concurrency=1,10,50,100,200 \
  --modes=controlled,max \
  --rounds=2 \
  --iterations=500 \
  --warmup=100 \
  --wallets=8000 \
  --out=artifacts/benchmarks-pgbouncer \
  --run-id=pgbouncer1 \
  --sample-interval=1000
```

The wrapper redirects only the benchmark variants to `127.0.0.1:6432`; harness administration
(dataset, advisory lock, invariants, `pg_stat_statements`) stays direct to PostgreSQL. Every report
records `SHOW POOLS`, `SHOW SERVERS`, `SHOW CLIENTS`, `cl_waiting` and `maxwait`.

### PgBouncer findings (`pgbouncer1`)

All 60 cells were valid: 30000 attempts/30000 posted, zero errors/failed/idempotent responses,
`invariants.ok=true`, `postedMatchesIterations=true`, and backend counts returned to baseline.
Full report: `artifacts/benchmarks-pgbouncer/REPORT.md`.

PgBouncer never queued clients: `clWaiting=0` and `maxwait=0` in every cell. Therefore the remaining
latency is not a PgBouncer server-pool queue.

| Mode / VUs | Variant | Direct p95 / ops/s | PgBouncer p95 / ops/s |
|---|---|---:|---:|
| max 100 | drizzle | 2474 ms / 64 | 4179 ms / 37.6 |
| max 100 | bunsql | 849 ms / 179 | 1729 ms / 88.8 |
| max 100 | optimized | 539 ms / 250 | 1121 ms / 113 |
| max 200 | drizzle | 7200 ms / 39.4 | 4595 ms / 51.5 |
| max 200 | bunsql | 1969 ms / 155.8 | 2674 ms / 95.7 |
| max 200 | optimized | 2009 ms / 132.2 | 2030 ms / 131.5 |

PgBouncer did not reliably improve p95 or throughput; it worsened `max c=100` for all three
variants. Client-side pool acquisition remained large at `c=200` (`612–2013 ms` mean), now in the
Bun.sql client pool before the connection reaches PgBouncer. PgBouncer is therefore not a standalone
fix. The final write-path decision was made after the Nginx + 3 API stage below.

## Nginx + 3 API stage

Nginx listens on `127.0.0.1:${LAB_NGINX_PORT:-8080}` and balances three local API replicas on
ports `3101`–`3103`; each replica connects through PgBouncer via
`apps/api-gateway/src/pgbouncer-replica.ts`. `X-Upstream-Addr` confirms round-robin across all
three replicas. `LAB_HOST_IP` pins the IPv4 host-gateway alias so Nginx does not retry an IPv6
address on each new upstream connection. The `http` benchmark variant drives the real
`/transfers` endpoint with the same dataset, concurrency matrix, warmup exclusion, rotation and
invariant checks. For that variant `acquireMs=0` and `transactionMs=0` by design; the end-to-end
HTTP time is reported in `sqlRoundTripMs`/`latencyMs` and must not be read as DB execution time.

Before the three-replica run, a focused one-replica HTTP control was measured against port `3101`
with the same PgBouncer backend, 500 iterations, 2 rounds and max concurrency `100/200`:

| VUs | p95 (r0 / r1) | posted ops/s (r0 / r1) |
|---:|---:|---:|
| 100 | 1698 ms / 1173 ms | 95.0 / 105.3 |
| 200 | 1748 ms / 2007 ms | 128.5 / 122.2 |

All four cells passed invariants and pool isolation. Report: `artifacts/benchmarks-http-single/REPORT.md`.
That control predates the PgBouncer stats fix, so its summary has `pooler.enabled=false` even though
traffic passed through PgBouncer.

The final three-replica matrix completed 20/20 valid cells: 10000 attempts/10000 posted, zero
errors/failed/idempotent responses, all invariants and pool-isolation checks passing, and
`cl_waiting=0`/`maxwait=0` in every cell. Report: `artifacts/benchmarks-http-nginx3-final/REPORT.md`.
Consolidated comparison: `artifacts/FINAL_COMPARISON.md`.

| Mode / VUs | HTTP p95 (r0 / r1) | posted ops/s (r0 / r1) |
|---|---:|---:|
| max 50 | 840 ms / 844 ms | 105.7 / 89.4 |
| max 100 | 1563 ms / 1275 ms | 104.6 / 111.4 |
| max 200 | 1940 ms / 2350 ms | 117.4 / 103.9 |

Compared with the one-replica control, three replicas did not improve median p95 (`~1419 ms` vs
`~1436 ms` at c=100; `~2145 ms` vs `~1878 ms` at c=200) or median throughput (`108` vs `100` at
c=100; `111` vs `125` at c=200). The extra API processes therefore did not remove the shared Postgres
write-path limit. They remain useful as a topology/connection-boundary experiment, not as a measured
latency fix.

## Interpretation

| Observation | Conclusion |
|---|---|
| `acquireMs` high, `sqlRoundTripMs` low | driver/ORM pool queue or connection churn |
| `sqlRoundTripMs` high, system SQL time low | client-server RTT, result mapping, event loop or WSL networking |
| `transactionMs` and lock waits high | row-lock contention / transaction shape |
| DB CPU and active backends high, latency flat | PostgreSQL saturation |
| PgBouncer `cl_waiting=0`, `maxwait=0`, p95 unchanged/worse | pool queue was not the proximate bottleneck |
| 1 API → 3 API does not improve p95 or throughput | shared Postgres write path, not HTTP fan-out, is limiting |

## Final decision

The measured proximate bottleneck for the original `p95=5954ms` was client-side pool acquisition and
the heavier Drizzle transaction shape under high concurrency, not a PgBouncer server-pool queue and
not HTTP/app CPU. This is supported by the direct A/B/C matrix, the PgBouncer matrix and the
one-replica vs three-replica HTTP controls. It is not a claim about unmeasured hardware, WSL/network
or PostgreSQL internals beyond these experiments.

The runtime write path stays on the consolidated Bun.sql implementation in
`packages/transfers/src/sql-runtime.ts`: it has the lowest or tied-lowest p95 at `max c=100` in both
direct and PgBouncer stages, the best PgBouncer throughput at `max c=200`, and the real HTTP stage
passes every correctness and pool-isolation gate. The API process now uses exactly one Bun.SQL pool
for all runtime SQL, including account/wallet/ledger/transfer reads and `/load/setup`; Drizzle stays
for schema, migrations, benchmark comparison, and the separate relay/analytics processes.
PgBouncer and the three API replicas remain as the lab topology/connection boundary, not as the
cause of the p95 improvement.

## Official `load:100k` rerun on Bun.sql

`bun run load:100k` was rerun with the final Bun.sql runtime and the unchanged official profile.
Artifact: `artifacts/load/100k-2026-11-29T12-58-45-403Z.json`.

| Metric | Baseline Drizzle | Bun.sql rerun |
|---|---:|---:|
| Attempts / successful | 100000 / 100000 | 100000 / 100000 |
| Errors / timeouts | 0 / 0 | 0 / 0 |
| RPS | 51.68 | 135.11 |
| p50 / p90 / p95 / p99 (ms) | 3492 / 5033 / 5954 / 8228 | 1230 / 2384 / 3150 / 4708 |
| `p(95)<2000` | FAIL | FAIL |

Bun.sql reduced p95 by ~47% and increased throughput by ~2.62×, but the official threshold is still
not met. API-side `submit_total` mean was ~1.15s and HTTP p95 ~2.44s in the post-run window.
Postgres had 144 connections at `max_connections=400`, no lock waiters at the snapshot, and only the
one historical outbox-relay/cleanup deadlock.

PgBouncer never queued clients and three API replicas did not improve the HTTP stage, so the
remaining tail is not explained by PgBouncer queueing or HTTP fan-out. Bun.sql pool acquisition is
now instrumented with `lab_db_connection_wait_seconds` and the `pool_acquire` stage; the smoke API
showed 90/100 acquisitions below 1ms and 10 between 0.25s and 2.5s at low concurrency. Also under
observation: `transfers.outbox` had 73783 pending rows and Kafka consumer lag ~11k after the run,
with publish rate ~63.6/s against a write rate of ~135/s. These are observations, not a proven root
cause.

No threshold or profile was changed. No merge into `main` or push of `dev-bun` was performed.

## One-pool API runtime check

The API dependency graph was split so runtime modules use `@lab/database/bun-client` and Drizzle
code lives under dedicated subpaths. A bundled API entrypoint contains one `new Bun.SQL(...)` and
no postgres.js/Drizzle constructors. After restarting only the 3101 replica, `pg_stat_activity`
showed 80 `lab_api_bun` client backends for that replica alongside 80 unnamed backends for the
older 3000 replica, with no API-owned postgres.js backend. Gates passed: typecheck, lint, unit
15/15, integration core 5/5, equivalence 21/21, manual endpoint checks, and fresh smoke
100/100 with all thresholds passed. The separate reserved-connection-during-Redis-invalidation
defect was intentionally left for its own controlled experiment.

## Passing official `load:100k` with per-stage instrumentation

After the one-pool refactor, stage timers and pool wait/lease metrics were added (`25841bb`,
`e8a0b7f`, `8d1d132`). The default 3000 API was restarted, the 3101 replica was stopped, and
neither outbox-relay nor analytics-worker was running. The unchanged official profile passed:
`artifacts/load/100k-2026-11-29T14-06-08-180Z.json` — 100000/100000, zero errors/timeouts,
RPS `214.10`, p50/p90/p95/p99 `772.9/1345.4/1715.1/3621.6ms`, all thresholds passed.

The 1 Hz sampler and cumulative histograms show where the time goes:
- `pool_acquire` mean `473.8ms`, p95 `1000ms`, p99 `2500ms`; waiters avg `95.6`/max `120`,
  reserved avg `75.2`/max `80`, zero errors/timeouts.
- `pool_lease` mean `369.5ms`, p95 `1000ms`; `tx_commit` mean `139.4ms`; all other SQL stages
  mean `30–41ms`.
- Redis invalidation mean `18.9ms`; rate limiter mean `21.5ms`, p95 `100ms`.
- PostgreSQL lock waits were rare (avg `0.5`, peak `39`), IO waits modest (avg `2.7`, peak
  `28`), no deadlocks, `764MB` WAL.

Redis command execution is microseconds (`DEL` `2.91µs`, `INCR` `9.70µs` per call). The tens of
milliseconds seen by the client are RTT/event-loop delay on a constrained i5-6200U / WSL2 host
(2 cores, 4 threads; WSL2 sees 3.77GB; Postgres capped at 1GiB). The previous failing run had
relay and analytics workers competing for those resources; this one did not. The likely cause of
the improvement is therefore reduced host contention, not yet a proven code fix. The dominant
tail remains pool acquisition and lease; Redis is a smaller additional tax.
