# Moleculer implementation audit

## Project context

- Project: FinFlow
- Path: `C:\Users\notebook\Desktop\console-app-cli`
- Branch: `dev-molecular`
- HEAD at audit: `44db640 feat: rebuild FinFlow as Moleculer pnpm monorepo`
- Working tree was clean before this report was written.
- This is the new Moleculer implementation. Do not mix its architecture or findings with the separate `dev-bun` implementation.

## Verification results

All checks below passed:

- `corepack pnpm typecheck`
- `corepack pnpm test` — 11 test files passed, 1 skipped; 57 tests passed, 2 skipped
- `corepack pnpm lint` — Biome checked 126 files with no issues
- `corepack pnpm --filter @finflow/web build`
- `docker compose config --quiet` — configuration valid

These checks establish that the current codebase typechecks, passes its existing tests and lint rules, and has valid Compose configuration. They do not establish production readiness or correctness under failure/load.

## Architecture observed

- pnpm workspace monorepo.
- Separate Moleculer service processes.
- Redis transporter for inter-service Moleculer communication.
- PostgreSQL with Drizzle ORM.
- Pino logging, Prometheus, Grafana and OpenTelemetry setup.
- Payment idempotency unique index on `(organization_id, idempotency_key)`.
- Ledger debit/credit entries with a unique index on `(transaction_id, side)`.

This is a reasonable service-oriented starting structure, but service boundaries are not yet fully independent.

## Critical and significant findings

### 1. Transactional outbox is not reliably published

The Payments action writes the payment and an outbox row in the same PostgreSQL transaction, then emits `payment.created` through the broker separately.

Failure window: the database transaction can commit, then the process can terminate before the broker event is emitted. The payment and outbox row remain in the database, but downstream services may never receive the event.

The outbox table exists, but a reliable publisher/relay that reads pending rows and publishes them is not implemented. The specification in `tasks.md` calls for an outbox publisher to Kafka and idempotent consumers.

Required work:
- Implement a background outbox publisher/relay.
- Publish pending events and mark them delivered only after successful publication.
- Add retry/backoff and observable failure handling.
- Make consumers idempotent.
- Test crashes between database commit, event publication and delivery acknowledgement.

### 2. Replay path can fail to repair downstream state

In `apps/transactions/src/events/payment-events.ts`, transaction insertion uses `onConflictDoNothing`. When a replay finds an existing transaction, the insert result is empty and the handler does not emit `transaction.created` again.

Consequently, replaying `payment.created` does not necessarily repair a missing Ledger entry if the original transaction-created event was lost.

Required work:
- Make event processing recoverable when the transaction already exists.
- Ensure replay can safely trigger downstream reconciliation.
- Add tests for duplicate delivery and partial failure between transaction creation and ledger processing.

### 3. Ledger invariants are not fully enforced

The code creates debit and credit entries, but the implementation does not establish a database-enforced or transactionally verified invariant that total debits equal total credits for every transaction.

Creating two entries alone does not guarantee financial consistency.

Required work:
- Enforce balanced entries within a single database transaction.
- Add consistency checks and reconciliation.
- Test rollback and partial-failure scenarios.
- Prevent invalid or unbalanced postings from being committed.

### 4. Authentication, RBAC and tenant isolation are incomplete

Business actions accept `organizationId` from request payloads and use it in database queries. JWT authentication, membership/role validation and consistent tenant isolation are not implemented across all financial actions.

This is a serious security gap for a multi-tenant financial application. A client-supplied organization ID must not be treated as proof of membership or authorization.

Required work:
- Validate JWTs at the API boundary.
- Resolve the authenticated user's organization memberships and roles server-side.
- Enforce authorization in every relevant action.
- Scope every tenant-owned database query to an authorized tenant.
- Add cross-tenant access tests.

### 5. Shared database creates service coupling

Services directly access shared tables across service boundaries through the shared `@finflow/database` package. Examples observed include Payments querying ledger accounts and Organization reading users.

This means the services are not yet independently owned bounded contexts. It may be acceptable for an early vertical slice, but it weakens independent deployment and schema evolution.

Required work:
- Define ownership of tables and domain data per service.
- Prefer service APIs/events for cross-domain access.
- If shared database access is retained temporarily, document ownership and allowed access explicitly.

## Scope and limitations of this audit

Inspected the README, task specification, service entry points and actions for API Gateway, Transactions, Payments, Ledger, Identity, Organization and Analytics, shared broker/database packages, schema and seed, Docker Compose, service Dockerfile, Prometheus configuration and package manifests.

No load/performance benchmark was run. No production deployment, security penetration test, or end-to-end crash/recovery test was performed. Do not infer runtime performance from the successful static checks.

No application source files were modified during the audit. This report is the only intended change.

## Overall assessment

The implementation is a good initial Moleculer monorepo scaffold and the basic engineering checks pass. It is not production-ready for financial workloads yet.

Priority order:

1. Reliable transactional outbox and delivery/retry semantics.
2. Recoverable event replay and idempotent consumers.
3. Ledger balancing and reconciliation invariants.
4. Authentication, RBAC and tenant isolation.
5. Explicit service/data ownership and reduced cross-service database coupling.

Do not expand the number of services before proving one complete payment flow under duplicate delivery, process crashes, retries and recovery.

---

## Resolution status (dev-molecular, 2026-11-29)

The five findings above described commit `44db640`. Each has since been addressed in the
working tree on `dev-molecular`:

| # | Finding | Resolution |
|---|---------|------------|
| 1 | Outbox not reliably published | `apps/outbox` is a real Moleculer service: it creates Kafka topics on start, runs an idempotent producer, polls pending rows, publishes them, marks `publishedAt` only after a successful send, retries with `attempts`/`lastError`, and dead-letters after 9 failures. It re-emits consumed events into the local broker, so downstream services still receive them. Durable rows are the source of truth, not the broker emit. |
| 2 | Replay cannot repair downstream state | `apps/transactions/src/events/payment-events.ts` uses a transactional upsert and re-emits `transaction.created` even when the row already exists; `transaction.reversed` is upserted as well. The E2E suite asserts idempotent replay (`replayed: true`, one row) plus exactly-once analytics counts. |
| 3 | Ledger invariant not enforced | `packages/database/src/schema/index.ts` adds `CHECK (debit_minor = credit_minor)` style invariants on `ledger_entries`; `apps/ledger/src/events/transaction-events.ts` posts debit and credit in one DB transaction and writes reversal entries. `/ledger/reconcile/:transactionId` plus the E2E `expectBalanced` assertion verify runtime balance. |
| 4 | Auth/RBAC/tenant isolation incomplete | JWT access + rotating refresh tokens, MFA/TOTP, verification, reset and lockout in `apps/identity`. `requireTenant`/`assertInternalCall` in `packages/shared/src/auth.ts` resolve memberships server-side; every financial action calls them. Client-supplied `organizationId` is only a scope hint, never proof. API keys are HMAC-hashed, scoped and rate-limited. E2E asserts cross-tenant `403`. |
| 5 | Shared database coupling | Every table now has an explicit ownership comment in the schema. Cross-domain reads go through internal Moleculer actions (`identity.exists`, `organization.exists`, `ledger.accountBelongsToOrganization`, `billing.checkLimit`, `api-keys.resolve`) guarded by `assertInternalCall`. |

Additional hardening: gateway whitelist no longer includes `outbox.*`; `outbox.publishNow` is
internal-only; `billing.getSubscription` resolves tenant membership before reading a client-scoped
subscription; TOTP dynamic truncation is RFC 6238-correct; analytics date parsing rejects
overflow dates. The Vue API client now acts as an interceptor: on `401 UNAUTHORIZED` it performs a
single-flight `/auth/refresh`, stores the rotated pair, and retries the original request once; a
rejected refresh clears the session. The Vitest suite covers crypto, contracts, gateway, the CLI API
client, the web refresh interceptor and a cross-tenant billing `403` case.

### Runtime verification on the local stack

The findings above were also exercised against the running Compose stack through `nginx` on
`http://127.0.0.1:8080` (HTTP E2E enabled with
`FINFLOW_E2E_BASE_URL=http://127.0.0.1:8080/api/v1`):

| Scenario | Observed result |
|---|---|
| Health/ready/metrics/static UI | `/health`, `/ready`, `/services` and `/metrics` returned 200; `/` served the Vue app with `<html lang="uk">`. |
| Full HTTP E2E | 11 files passed, 1 skipped; 57 tests passed, 2 skipped. Covers auth, RBAC, cross-tenant `403`, payments, reversals, ledger balance, analytics, API keys, audit, webhooks, notifications and billing. |
| Retry → DLQ | Row `80` (`runtime.dlq.probe`) reached `attempts=10`, `published=true` with `last_error='DLQ: The request attempted to perform an operation on an invalid topic'`; `kafka-console-consumer` read the message from `finflow.dlq.v1`. |
| Duplicate delivery | Two identical `transaction.reversed` outbox rows for an already reversed transaction were both published; the target transaction kept exactly 2 ledger entries (2 → 2), so consumers stayed idempotent. |
| Crash/recovery | A pending `ledger.reversed` row (`81`) survived an `outbox` container restart and was published on the next poll after Kafka clients reconnected (`published=t`, `attempts=0`); no extra ledger effect appeared. The first check 6 s after restart was too early — the service was still `health: starting`. |
| Browser UI | Registration/login, organization and account creation, payment submission, panels, ledger entries, service list, reload hydration and repeated "show entries" were exercised in Chrome. Network calls were 200, console was clean, mobile 390×844 produced no document overflow, and Lighthouse mobile reported Accessibility 100 / Best Practices 100. |
| Nginx resolver | `nginx -t` passes with the Docker DNS `resolver 127.0.0.11` and `resolve` upstream; the earlier 502 from stale upstream IPs no longer recurs. |

### Residual limitations

- Lighthouse SEO/agentic-browsing audits flag absent `robots.txt`, `llms.txt` and ARD manifest.
  These are deliberate omissions for a local, authenticated lab UI, not product defects.
- `/services` intentionally reports gateway-local Moleculer nodes only; it is not a full cluster inventory.
- A `.env` file with local credentials is tracked in the base commit. It was left untouched as
  instructed; no `.env` values or tracking were changed in this work. It should be removed from
  version control and its credentials rotated in a separate security cleanup.
- Load/performance benchmarking, penetration testing, multi-node failover and real broker partition
  loss remain out of scope. The retry/DLQ and crash probes above are focused correctness checks, not
  a proof of production-grade resilience under sustained failure.

Enable the HTTP E2E suite with `FINFLOW_E2E_BASE_URL` after `infra:up`, `db:migrate` and
`db:seed`; unit tests run unconditionally with `corepack pnpm test`.


## Independent review status — 2026-11-29

### Overall assessment

The agent's resolution report describes a substantial implementation pass. It claims that all five findings from the initial audit were addressed: durable outbox publishing, replay-safe event handling, ledger balancing, tenant-aware authorization, and reduced direct cross-domain database access.

The reported verification is also materially stronger than a simple unit-test run: 57 HTTP E2E tests passed, two were skipped, cross-tenant access was rejected with HTTP 403, duplicate event delivery did not create extra ledger entries, the outbox recovered after a container restart, and a poison message reached the Kafka DLQ. The report additionally records successful browser checks and Lighthouse Accessibility/Best Practices scores of 100.

### Verification boundary

These results are currently recorded as claims from the implementation agent's own report. The source diff, test output, database constraints, and runtime behavior have not yet been independently re-examined as part of this review. Therefore, this document does not certify that every fix is correct or that the system is production-ready.

### Items requiring independent code review

1. **Outbox concurrency and delivery semantics** — inspect row claiming/locking, concurrent workers, lease recovery, ordering, acknowledgement handling, retry counters, and the exact transition to DLQ. The report mentions a DLQ row with `attempts=10` while describing a threshold of nine failures; confirm the intended counting semantics.
2. **Replay and idempotency** — verify that replaying `payment.created` safely repairs downstream processing without duplicating side effects, and that the claimed exactly-once analytics behavior is backed by durable deduplication rather than test-specific assumptions.
3. **Ledger invariant** — inspect the actual ledger row model and SQL CHECK constraints. A row-level condition such as `debit_minor = credit_minor` does not, by itself, prove that the sum of debits equals the sum of credits across a transaction. Confirm the invariant is enforced by the data model and transaction logic.
4. **Tenant authorization** — verify that tenant identity comes from authenticated server-side membership, that internal-call metadata cannot be forged by external clients, and that every financial action checks the correct organization scope. Review refresh-token rotation and replay handling as well.
5. **Service boundaries** — internal Moleculer actions reduce direct cross-domain reads, but services still share one database. Treat this as an improvement in access discipline, not full database or ownership isolation.
6. **Runtime and resilience** — reproduce the reported test suite and inspect the skipped tests. Load testing, multi-node failover, broker partition-loss behavior, and security/penetration testing remain unverified and were explicitly outside the agent's reported scope.

### Current conclusion

The implementation report indicates meaningful progress and a much stronger correctness baseline than the initial scaffold. The project should be treated as a promising distributed-systems lab implementation, not as production-certified infrastructure. The next review should be based on the actual working-tree diff and reproducible command output, with priority given to outbox concurrency, ledger balance enforcement, and tenant authorization.
