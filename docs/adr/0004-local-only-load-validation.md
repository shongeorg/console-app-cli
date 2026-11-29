# ADR 0004: Local-only load targets and measured 100k iterations

- Status: accepted
- Date: 2026-11-29

## Context

Load scripts must never point at a real payment service or arbitrary URL. A report
is only useful if the iteration count and thresholds are machine-verifiable.

## Decision

`apps/load-generator/src/run.ts` validates `LAB_API_URL` against an explicit local
allowlist, rewrites loopback hosts for Docker, and runs k6 in the Compose `load`
profile. k6 writes a JSON summary via `handleSummary()`; the wrapper enriches it
with Prometheus data and fails on exact-count mismatches, failed requests, timeouts,
or failed thresholds. `load:100k` uses `shared-iterations` with exactly 100000
iterations and 100000 unique idempotency keys.

## Consequences

- A typo such as a production hostname fails before any request is sent.
- The 100k command cannot silently report a partial run as successful.
- Reports are reproducible artifacts under `artifacts/load/`.
