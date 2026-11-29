# Runbook: local development

## Prerequisites

- Bun 1.4+
- Docker Desktop with Compose v2
- No locally installed k6, Kafka, Postgres, Redis, or DynamoDB required
- This branch is a separate Bun project. The legacy npm CLI from `main` is not
  runnable here; use `main` for that workflow.

## First start

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
bun install
bun run infra:up
bun run db:migrate
```

`.env` is never overwritten. All defaults are safe local-only values. Do not put real
credentials or production URLs in `.env` or `.env.example`.

Start the application processes in separate terminals:

```powershell
bun run api        # :3000
bun run relay      # metrics :9465
bun run analytics  # metrics :9466
bun run stream     # :3004
```

## Health checks

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
Invoke-RestMethod http://127.0.0.1:3000/ready
Invoke-RestMethod http://127.0.0.1:3004/health
Invoke-RestMethod http://127.0.0.1:9465/healthz
Invoke-RestMethod http://127.0.0.1:9466/healthz
```

Useful endpoints: Prometheus `:9090`, Grafana `:3001` (`admin/admin` from
`.env.example`), API metrics `:3000/metrics`.

## Tests

```powershell
bun run typecheck
bun run lint
bun run test
bun run test:integration   # requires infra up + migrated DB
```

Unit tests are in `tests/unit`. Integration tests cover transactional invariants,
fault/recovery paths, real Kafka lag, and the full API → Postgres → outbox → Kafka →
DynamoDB chain. The wrapper runs them sequentially (with an explicit 60s/120s timeout)
because they share process-level clients.

## Load and fan-out checks

```powershell
bun run load:smoke
bun run load:stream --clients 20 --events 20
bun run load:100k
```

Reports land in `artifacts/load/`. The API must be reachable at `LAB_API_URL`;
anything other than a local URL is rejected before Docker is invoked.

## Data notes

- PostgreSQL data persists in `lab-postgres-data`.
- Kafka data persists in `lab-kafka-data`.
- DynamoDB Local uses `-inMemory`, so projections disappear on container restart.
  Re-run `bun run db:migrate` to recreate tables; projections are derived data.
- `bun run infra:down` stops containers without deleting volumes.

## Common fixes

- **`db:migrate` hangs:** confirm `docker compose ps` shows Postgres healthy and
  `lab-dynamodb` is not logging SQLite permission errors; the Compose service uses
  in-memory mode specifically to avoid host volume permission problems.
- **Kafka leader/coordinator errors on startup:** wait for `lab-kafka` to report
  healthy, then restart `relay`, `analytics`, and `stream`. The healthcheck uses a
  60s timeout and 30s start period because `kafka-topics.sh --list` takes about 40s
  on this host; the old 10s timeout marked a healthy broker as unhealthy.
- **429 responses during load:** `LAB_RATE_LIMIT_PER_MINUTE` defaults to 300000;
  raise it locally if you intentionally run a higher rate.
