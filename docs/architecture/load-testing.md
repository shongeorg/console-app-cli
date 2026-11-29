# Load testing

## Targeting rules

Every `load:*` command calls `assertLocalUrl` on `LAB_API_URL` before doing any work.
Only `127.0.0.1`, `localhost`, `::1`, and `host.docker.internal` are accepted.
The wrapper then rewrites a host loopback URL to `host.docker.internal` so the k6
container can reach the API. Arbitrary or production URLs are rejected.

k6 is not installed on the host: it runs through the Docker Compose `load` profile.
The API, outbox relay, and analytics worker must already be running. The SSE fan-out
profile uses Bun's native `fetch` against `LAB_STREAM_URL` (default
`http://127.0.0.1:3004`) and applies the same local-URL validation.

## Profiles

| Command | Executor | Volume | Purpose |
| --- | --- | --- | --- |
| `load:smoke` | shared iterations | 100 iterations, 10 VUs | Fast correctness check |
| `load:baseline` | shared iterations | 10,000 iterations, 50 VUs | Sustained baseline with 1 req/s/VU pacing |
| `load:stress` | ramping VUs | up to 200 VUs | Saturation behaviour |
| `load:spike` | ramping VUs | up to 300 VUs | Abrupt burst |
| `load:soak` | constant VUs | 50 VUs | Short soak (configurable duration) |
| `load:stream` | Bun SSE clients | 20 clients × 20 events | SSE fan-out and cursor replay |
| `load:100k` | shared iterations | exactly 100,000 iterations, 200 VUs | Required measured run |

All HTTP profiles submit signed integer-amount transfers against deterministic fixture
wallets created through `/load/setup`. Each iteration uses a unique idempotency key.

## Report format

Each run writes `artifacts/load/<scenario>-<runId>.json`. The report contains:

- `iterations`, `transferAttempts`, `successfulRequests`, `failedRequests`
- `requestsPerSecond`
- `latency.p50`, `latency.p90`, `latency.p95`, `latency.p99` (ms)
- `timeouts`, `errors.network`, `errors.client`, `errors.server`
- `thresholds` from k6
- `serviceMetrics` from Prometheus (request rate, p95, consumer lag, memory)

`load:100k` is accepted only if k6 completed exactly 100,000 iterations and 100,000
transfer attempts, there were no failed requests or timeouts, and every k6 threshold
passed. Any broken threshold makes the command exit non-zero.

The `load:stream` report is `artifacts/load/stream-fanout-<runId>.json`; it records
per-client delivery, fan-out latency percentiles, and cursor replay duplicates/gaps.

## Failure thresholds

k6 enforces `http_req_failed rate<0.01` and `http_req_duration p(95)<2000ms`. The
wrapper additionally fails on failed requests, timeouts, unexpected iteration counts,
and any `thresholds.*.ok === false`. HTTP 4xx/5xx are counted separately in the report.

## Reproducing the measured run

```powershell
bun run infra:up
bun run db:migrate
bun run api
bun run relay
bun run analytics
bun run load:100k
```

See `docs/runbooks/local-development.md` for the full startup order and
`docs/runbooks/incident-recovery.md` if lag or outbox backlog grows.
