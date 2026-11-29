# Agent Task: Stabilize and Fix console-app-cli

## Goal

Audit and improve the existing CLI without rewriting the project from scratch. Preserve the current architecture and public command behavior wherever possible. Fix confirmed bugs first, then improve reliability, consistency, and test coverage.

Work directly in the existing project. Do not replace working modules just to impose a different architecture. Do not add dependencies unless there is a clear technical reason.

## Rules for the Agent

1. Inspect the current implementation before editing. The notes below are an audit checklist, not permission to assume the code has not changed.
2. Verify every suspected issue against the current source.
3. Make changes in small, coherent steps.
4. Preserve existing command names, aliases, output conventions, and database data unless a change is required to fix a bug.
5. Do not delete user data, reset the database, or run destructive Prisma commands.
6. Do not modify `.env` secrets. Keep real credentials out of logs and commits.
7. Keep `.env.example` synchronized with the configuration actually required by the application.
8. Add or update tests for every bug fix.
9. Run the relevant tests after each area of changes, then run the complete test suite.
10. Report what changed, which tests were run, and any remaining issues. Do not claim tests passed unless they were actually executed.
11. Avoid broad refactors mixed with bug fixes. If a refactor is needed, isolate it and explain why.
12. Keep code readable and consistent with the existing project style.

## Priority 0 — Critical Runtime Bugs

### 1. Fix required-field handling in CreateNoteCommand

Inspect the call to `getRequiredFields()` and how its result is consumed.

Potential failure:
- The result is destructured immediately.
- If validation returns `null` or another failure value, destructuring throws before the command can report a useful validation error.

Required result:
- Handle validation failure before destructuring.
- Return a clear user-facing error.
- Do not create a note when required fields are missing or invalid.
- Add tests for missing title, content, and category ID, plus valid input.

### 2. Repair password prompt behavior

Inspect `src/utils/prompts.js`, especially `password()`.

Potential problems:
- The implementation combines `readline.question()` with a separate stdin data listener.
- Password input may be captured incorrectly, echoed, or left with active listeners.
- Multiple readline interfaces may compete for the same stdin stream.

Required result:
- Implement password input using one coherent input mechanism.
- Do not display the password while typing.
- Restore terminal echo and raw-mode state after success, failure, or interruption.
- Remove listeners and close resources reliably.
- Handle Enter, Ctrl+C, and empty input.
- Add tests where practical; isolate terminal-specific behavior behind testable functions.

### 3. Fix undefined ANSI styles

Inspect the ANSI constants and all their usages.

Known suspicion:
- `ANSI.dim` is used but may not be defined.

Required result:
- Define every referenced style or remove invalid references.
- Search the entire project for `ANSI.` usages and verify each property exists.
- Ensure color formatting can be disabled or safely degraded when output is not a TTY, if the project already supports such behavior.

## Priority 1 — Input, CLI and Lifecycle Reliability

### 4. Unify readline lifecycle

Inspect the main CLI input loop and `src/utils/prompts.js`.

Potential problem:
- The application may create separate readline interfaces over the same stdin/stdout streams.
- This can cause competing input handlers, duplicated prompts, or broken interactive flows.

Required result:
- Prefer a shared readline/input abstraction where appropriate.
- Ensure each prompt has a clear owner and deterministic cleanup.
- Verify that interactive commands return control to the main CLI correctly.
- Test sequential prompts and command execution after a prompt.

### 5. Improve command input validation and error handling

Audit all commands, not only CreateNoteCommand.

Required result:
- Validate IDs, required strings, numeric values, and optional arguments at the command boundary.
- Handle malformed input without uncaught exceptions.
- Keep error messages understandable and consistent.
- Do not silently swallow errors that should be visible to the user.
- Avoid leaking database URLs, credentials, stack traces, or other sensitive configuration in normal CLI output.
- Keep detailed diagnostic information available in development where appropriate.

### 6. Resolve command and alias collisions

Inspect command registration and the complete alias map.

Known suspicion:
- More than one command may use the same alias, for example `notes` and `note` both potentially using `n`.
- Help/history aliases may also conflict.

Required result:
- Detect duplicate command names and aliases during registration.
- Give each alias one unambiguous owner.
- Preserve established aliases where possible; document any unavoidable changes.
- Add tests for command lookup by name and alias, including duplicate registration.

### 7. Correct asynchronous test assertions

Search tests for async callbacks passed to synchronous assertions.

Known suspicion:
- `assert.doesNotThrow(async () => ...)` does not correctly assert asynchronous rejection behavior.

Required result:
- Use `assert.doesNotReject()` for promises that must resolve.
- Use `assert.rejects()` for promises expected to reject.
- Ensure every asynchronous test returns or awaits the promise.
- Check that test failures produce a non-zero process exit code.

## Priority 2 — Prisma and Database Correctness

### 8. Centralize Prisma client lifecycle

Inspect `src/lib/prisma.js` and application startup/shutdown.

Potential problems:
- An asynchronous disconnect handler attached to the process `exit` event cannot be awaited reliably.
- Handling `uncaughtException` inside the Prisma module mixes database infrastructure with application lifecycle management.
- Multiple shutdown handlers can cause duplicate disconnect attempts.

Required result:
- Keep Prisma client creation and access in the Prisma module.
- Move process lifecycle handling to the application entry point.
- Handle SIGINT and SIGTERM through one graceful shutdown path.
- Disconnect Prisma exactly once where possible.
- Set the appropriate exit code on fatal errors.
- Do not continue normal operation after an uncaught fatal exception.
- Ensure tests can close the Prisma client cleanly.

### 9. Make database operations race-safe

Inspect update/delete flows in NoteService and CategoryService.

Potential problem:
- Checking whether a record exists and mutating it in separate operations creates a race window.

Required result:
- Prefer a single mutation operation and handle Prisma's not-found error where supported.
- Preserve the current user-facing not-found behavior.
- Use transactions only where multiple related operations must be atomic.
- Add tests for missing records and database constraint failures.

### 10. Optimize statistics queries

Inspect `NoteService.getStats()` and category count logic.

Potential problem:
- Fetching every note just to calculate totals is inefficient.

Required result:
- Use Prisma aggregate/count/groupBy operations where they provide the required statistics.
- Avoid loading full note records when only counts are needed.
- Preserve the existing statistics output and semantics.
- Add tests for an empty database, archived notes, and category counts.

### 11. Verify database provider and environment configuration

Compare:
- `prisma/schema.prisma`
- `.env.example`
- `package.json`
- README and setup instructions
- actual Prisma client initialization

Known suspicion:
- Documentation may describe SQLite while the Prisma schema uses PostgreSQL.
- The example connection string may not match the configured Prisma provider.

Required result:
- Establish the actual intended database provider from the schema and current implementation.
- Make documentation and `.env.example` consistent with it.
- Do not switch database providers as part of this task unless the current setup is demonstrably broken and the change is explicitly justified.
- Validate missing or malformed DATABASE_URL with a clear startup error.
- Keep real `.env` values untouched.

### 12. Review custom .env parser

Inspect `src/lib/config.js`.

Check handling of:
- quoted values;
- values containing equals signs;
- whitespace;
- empty values;
- comments;
- malformed lines;
- existing process environment variables.

Required result:
- Define and test the intended precedence between process environment and file values.
- Do not overwrite externally supplied environment variables unexpectedly.
- Prefer a well-maintained existing dotenv dependency only if one is already installed or adding it is justified. Otherwise keep the parser small and tested.
- Never print secret values in validation errors.

## Priority 3 — Maintainability and Performance

### 13. Review command entry points

Inspect root `index.js` and `src/index.js`.

Potential problem:
- Both may contain overlapping startup logic or represent an outdated entry point.

Required result:
- Determine which entry point is used by `package.json` and supported scripts.
- Keep one canonical startup implementation.
- Make the other entry point a minimal compatibility wrapper only if required.
- Do not break direct execution or npm scripts.

### 14. Improve command history reliability

Inspect `src/utils/history.js`.

Check:
- synchronous file I/O;
- missing or inaccessible history directory;
- malformed history file;
- maximum history size;
- concurrent writes;
- silent error handling.

Required result:
- Preserve the current history format unless migration is necessary.
- Handle a missing or malformed history file safely.
- Keep the configured history limit.
- Avoid silently losing user data.
- Do not introduce a database table for history unless there is a demonstrated requirement.

### 15. Review service and command boundaries

Inspect NoteService, CategoryService, and all command classes.

Required result:
- Keep database access in services rather than duplicating Prisma queries in commands.
- Keep formatting and terminal interaction out of database services.
- Avoid unnecessary abstractions and overengineering.
- Normalize service return/error behavior where it improves consistency.
- Do not change public behavior without tests and a clear reason.

## Priority 4 — Test Coverage

Review the existing test runner and all test directories.

Add or improve coverage for:

- command registration and alias resolution;
- invalid and missing command arguments;
- CreateNoteCommand required fields;
- password prompt cleanup and input handling;
- NoteService CRUD operations;
- CategoryService CRUD operations;
- not-found behavior;
- statistics for empty and populated databases;
- archived notes;
- malformed configuration;
- missing DATABASE_URL;
- history file missing/corrupted;
- graceful shutdown where practical.

Testing requirements:
- Prefer isolated unit tests for command and service logic.
- Mock Prisma for unit tests where appropriate.
- If integration tests use a real database, clearly separate them from unit tests.
- Never point tests at the user's production database.
- Do not run destructive migrations or database resets against an unknown DATABASE_URL.
- Ensure test cleanup closes open handles and Prisma connections.

## Execution Plan

Perform work in this order:

1. Inspect the current repository state, package scripts, Prisma schema, command registry, and existing tests.
2. Produce a short list of confirmed issues. Mark each item as confirmed, not present, or needs investigation.
3. Fix Priority 0 bugs and add regression tests.
4. Fix CLI input, alias, and asynchronous test issues.
5. Correct Prisma lifecycle and database operation inefficiencies.
6. Reconcile database configuration and documentation.
7. Improve history handling and module boundaries only where justified.
8. Run the full test suite and static checks available in package scripts.
9. Review the final diff for accidental changes, secrets, generated files, and unrelated refactors.

## Acceptance Criteria

The task is complete only when:

- Confirmed critical runtime bugs are fixed.
- Password input does not echo the entered password and cleans up terminal state.
- No command or alias collision remains.
- Async tests correctly detect both resolved and rejected promises.
- Prisma shuts down through a controlled lifecycle.
- Statistics do not load all notes merely to count them.
- Database provider, schema, environment example, and documentation agree.
- Existing command behavior is preserved unless a change is documented.
- New regression tests cover each fixed bug.
- The complete test suite has been executed and its actual result reported.
- The final report lists changed files, fixes, test commands/results, and known remaining limitations.

## Final Report Format

At completion, provide:

1. **Fixed** — confirmed bugs corrected.
2. **Improved** — reliability/performance improvements.
3. **Files changed** — concise file list with purpose.
4. **Tests** — exact commands executed and pass/fail results.
5. **Remaining** — unresolved issues or work intentionally deferred.

Do not mark an item complete if it was only inspected or discussed.


---

## Priority 5 — Local PostgreSQL with Docker Compose

### Objective

Make the project self-contained for local development: PostgreSQL must run locally through Docker Compose. The CLI and Prisma should connect to this local database by default during development.

Do not introduce a remote database dependency for local work. Do not replace PostgreSQL with SQLite.

### 16. Add Docker Compose configuration

Create a root-level `docker-compose.yml` with one PostgreSQL service.

Requirements:
- Use an official PostgreSQL image, preferably a stable major version compatible with the project's Prisma version.
- Configure database name, username, password, and port through environment variables.
- Use a named Docker volume for persistent database data.
- Add a healthcheck using `pg_isready`.
- Set a restart policy suitable for local development.
- Bind the database port to localhost where practical, rather than exposing it to the whole network.
- Do not add pgAdmin or other services unless the project has a real need for them.
- Do not hardcode production credentials.
- Keep the Compose file compatible with current Docker Compose v2.

### 17. Configure local environment variables

Update `.env.example` with the variables required by Docker Compose and Prisma.

Requirements:
- Keep `.env` local and do not overwrite existing secrets.
- Ensure the local `DATABASE_URL` points to the Compose PostgreSQL service from the host CLI, normally `localhost` plus the published port.
- Use the Compose service hostname only for applications running inside the Compose network.
- Keep variable names consistent between Compose, Prisma, and application configuration.
- Document the required variables and defaults.
- Do not commit real credentials.
- Do not put `.env` in `.gitignore` exceptions or otherwise make secrets trackable. Verify that `.env` remains ignored by Git.

### 18. Add safe database lifecycle scripts

Inspect existing npm scripts before changing them.

Add or normalize scripts for:
- starting the local database in detached mode;
- stopping the local database without deleting its data;
- viewing database logs/status;
- generating the Prisma client;
- applying development migrations;
- running tests against a dedicated test database.

Use clear names such as `db:up`, `db:down`, `db:logs`, and `db:status` if they do not conflict with existing scripts.

Important:
- `db:down` must not remove volumes.
- Never run `docker compose down -v` as a routine command.
- Never run `prisma migrate reset`, `prisma db push --force-reset`, or any destructive reset automatically.
- Do not silently modify or delete existing database contents.
- If a migration is needed, create it and explain its effect before applying it to any database whose purpose is unclear.

### 19. Verify Prisma and PostgreSQL integration

Inspect the existing Prisma schema and datasource configuration.

Required result:
- Prisma provider must match the actual local database.
- Prisma reads the intended connection string from the environment.
- `prisma generate` succeeds.
- The database can be started with Docker Compose and reports healthy.
- A non-destructive connection check succeeds.
- Existing migrations remain intact.
- Do not fabricate a baseline migration or delete migration history.
- If existing migrations cannot initialize a fresh local database, diagnose the issue and report it rather than deleting or rewriting migration history blindly.

### 20. Isolate test data

Tests must never accidentally use a production or unknown database.

Required result:
- Use a separate test database name or explicit test DATABASE_URL.
- Validate the target database before running integration tests.
- Do not run destructive cleanup against a database unless the test configuration has positively identified it as the dedicated test database.
- Prefer transaction rollback or isolated fixtures where practical.
- Keep unit tests independent of a running PostgreSQL instance when possible.
- Document which tests require Docker and which do not.

### 21. Add developer documentation

Update the README or the existing setup documentation with exact Windows PowerShell commands for:

1. Installing/starting Docker Desktop prerequisites, if not already covered.
2. Copying `.env.example` to `.env` without overwriting an existing `.env`.
3. Starting PostgreSQL with Docker Compose.
4. Waiting for the healthcheck.
5. Generating Prisma Client.
6. Applying migrations safely.
7. Starting the CLI.
8. Running unit and integration tests.
9. Stopping PostgreSQL without deleting its volume.
10. Viewing logs and checking container status.

Keep instructions aligned with the actual npm scripts and current Prisma setup. Do not document commands that have not been verified.

---

## Priority 6 — OpenCode Autonomous Execution Workflow

### Objective

Prepare the repository for iterative work by OpenCode using this file as the task specification. The agent must make measurable progress across separate runs without repeating completed work or making unsafe changes.

Do not assume a specific OpenCode automation feature exists in the installed version. Check the installed OpenCode version and available commands/documentation before configuring automation.

### 22. Create persistent task progress tracking

Create a root-level `AGENT_PROGRESS.md`.

It must contain:
- current task;
- task status: pending, in_progress, blocked, or done;
- files changed;
- tests executed and their actual results;
- unresolved issues;
- next task to execute;
- last completed step.

Update this file after each completed task. Do not mark a task done merely because files were edited; the acceptance criteria and relevant tests must pass.

### 23. Define the agent execution cycle

For each run, the agent must:

1. Read `AGENT_TASKS.md`, `AGENT_PROGRESS.md`, and the current Git status.
2. Inspect the relevant source files before making changes.
3. Select the highest-priority incomplete task.
4. Verify that the issue still exists in the current code.
5. Implement only that task or a tightly related set of fixes.
6. Add or update regression tests.
7. Run the narrowest relevant tests.
8. Review the diff for unrelated edits, secrets, generated files, and destructive changes.
9. Update `AGENT_PROGRESS.md` with evidence and actual test results.
10. Commit only if explicitly configured by the user; otherwise leave changes uncommitted.
11. Stop cleanly when blocked, when a required decision is needed, or when all tasks are complete.

### 24. Rules for repeated or scheduled runs

If OpenCode Automation or an external scheduler is available:

- Run one bounded task per invocation rather than launching an uncontrolled infinite loop.
- Use a lock or equivalent mechanism to prevent overlapping runs against the same working tree.
- Read progress state at the beginning of every run.
- Never repeat a completed task unless a regression or new evidence justifies reopening it.
- Never start a new task while the previous run is still modifying the repository.
- Set a reasonable execution timeout.
- Preserve logs and report failures.
- Do not automatically push to a remote repository.
- Do not automatically deploy.
- Do not automatically commit or amend commits unless the user explicitly configures that behavior.
- Do not automatically delete branches, files, Docker volumes, databases, or user data.
- Stop scheduling new work when all tasks are done or when the agent is blocked.

If the installed OpenCode version does not support native scheduled automation, do not invent configuration keys or commands. Report the available mechanism and leave scheduler setup documented separately.

### 25. Autonomous execution prompt

Use the following as the recurring OpenCode task prompt:

```text
Read AGENT_TASKS.md and AGENT_PROGRESS.md.

Inspect the current Git status and repository state. Select the highest-priority task that is not marked done. Verify that the issue still exists before changing code.

Implement one bounded task. Add or update regression tests. Run the relevant tests and report their actual results. Review the diff for unrelated changes, secrets, generated files, and destructive operations.

Update AGENT_PROGRESS.md with the task status, changed files, test commands and results, unresolved issues, and the next task.

Do not reset databases, delete Docker volumes, modify production data, expose secrets, push, deploy, or commit unless explicitly instructed. Do not mark a task done without verification.

If blocked or if a decision from the user is required, stop and record the blocker. If all tasks are complete, report completion and stop.
```

### Acceptance Criteria for Docker and Automation

- A fresh local PostgreSQL instance can be started through Docker Compose.
- PostgreSQL healthcheck reports healthy.
- Prisma connects to the local database using the documented environment configuration.
- Existing migration history is preserved.
- Routine stop commands preserve the named volume.
- Tests cannot accidentally target an unknown or production database.
- README setup instructions match the actual project scripts.
- `AGENT_PROGRESS.md` tracks verified progress between OpenCode runs.
- Repeated runs do not overlap or repeat completed work without cause.
- No unsupported OpenCode automation configuration is invented.


---

# Separate Track — TypeScript + Bun Distributed Systems Laboratory

## 26. Create an isolated development branch

Create a new Git branch named `dev-bun`.

Rules:
- First inspect `git status`, current branch, remotes, and recent commits.
- Do not discard, stash, reset, or overwrite uncommitted user changes.
- If the working tree is dirty, stop and report the exact files/status. Do not guess whether changes are safe to carry over.
- Create `dev-bun` from the current project branch only after confirming the working tree is clean.
- Do not merge into `main` or the current stable branch.
- Do not push the branch unless explicitly instructed.
- Keep the existing implementation intact on the original branch.
- Record the base commit in `AGENT_PROGRESS.md`.

All work described in this section belongs exclusively to `dev-bun`.

## 27. Rebuild the application track using TypeScript and Bun

The goal is not a mechanical file-extension conversion. Build a separate, production-style distributed systems laboratory that demonstrates real backend engineering concerns: transactional consistency, asynchronous messaging, idempotency, backpressure, retries, observability, fault handling, and load testing.

Runtime and language:
- Bun as the package manager, runtime, script runner, and test runner.
- TypeScript for all application source code.
- Strict TypeScript configuration.
- ESM modules.
- Bun workspaces for the monorepo.
- No JavaScript application source files in the new track. Configuration files may use formats required by their tools.
- Do not mix the legacy implementation into the new architecture.
- Keep generated files, build output, and dependencies out of Git.

Use the latest mutually compatible stable package versions at implementation time. Check compatibility with Bun before selecting libraries. Pin versions through the lockfile.

## 28. Build a realistic domain, not a CRUD demo

Use a simulated high-throughput financial transaction platform as the reference domain. It is a local engineering laboratory, not a real banking integration and not a system for handling actual money or personal financial data.

Core use cases:
- Create customer accounts and wallets.
- Submit a transfer between two wallets.
- Maintain an immutable double-entry ledger.
- Enforce currency and balance invariants.
- Prevent duplicate transfers through idempotency keys.
- Publish transaction lifecycle events.
- Deliver live transaction status to connected clients.
- Build asynchronous read models and analytics projections.
- Process a large stream of synthetic transactions.
- Recover safely from duplicate, delayed, reordered, and failed messages.

Important domain rules:
- PostgreSQL is the authoritative source of truth for accounts, transfers, and ledger entries.
- Every completed transfer must have balanced debit and credit ledger entries.
- A transfer must be atomic at the database level.
- Never use Redis or DynamoDB as the authoritative ledger.
- Do not use floating-point numbers for monetary amounts. Use integer minor units or a rigorously defined decimal representation.
- Make transfer processing idempotent.
- Use explicit transaction states and valid state transitions.
- Document consistency guarantees and failure behavior.
- Use synthetic fixtures only. No external banking APIs, real payment rails, or real customer data.

## 29. Target architecture

Create a Bun workspace monorepo. Suggested structure:

```text
apps/
  api-gateway/
  accounts-service/
  transfer-service/
  ledger-service/
  notification-stream/
  analytics-worker/
  load-generator/
packages/
  contracts/
  config/
  database/
  observability/
  test-utils/
  shared/
infra/
  docker/
  kafka/
  dynamodb/
  grafana/
  prometheus/
load/
  k6/
  scenarios/
docs/
  architecture/
  runbooks/
  adr/
```

Adjust boundaries when the implementation demonstrates a better design. Do not create empty services just to match this tree.

Service responsibilities:

### API Gateway
- HTTP entry point for clients.
- Request validation, authentication for local test identities, rate limiting, correlation IDs.
- Routes commands to the relevant service.
- Exposes health and readiness endpoints.
- Does not contain ledger business logic.

### Accounts Service
- Customer and wallet metadata.
- Account lifecycle and supported currencies.
- PostgreSQL persistence through Drizzle.
- Publishes account lifecycle events through the event pipeline.

### Transfer Service
- Validates and orchestrates transfer requests.
- Enforces idempotency.
- Coordinates the transfer lifecycle.
- Uses a transactional outbox rather than attempting a database write and Kafka publish as two unrelated operations.
- Applies bounded retries and explicit failure states.

### Ledger Service
- Owns immutable double-entry ledger records.
- Uses PostgreSQL transactions and database constraints.
- Rejects unbalanced entries.
- Provides auditable transaction history.
- Does not update or delete historical posted ledger entries; corrections use compensating entries.

### Notification Stream Service
- Consumes transaction events.
- Streams updates to connected clients using WebSocket and/or Server-Sent Events.
- Supports reconnect and replay from a cursor or event ID where feasible.
- Implements bounded buffers and backpressure.
- Does not promise exactly-once delivery to clients; document delivery semantics and make clients tolerate duplicates.

### Analytics Worker
- Consumes Kafka events.
- Builds asynchronous read models and aggregate metrics.
- Uses DynamoDB Local for a clearly defined high-volume key/value or time-bucketed projection use case.
- Demonstrates eventual consistency and projection rebuild.
- Does not become another source of truth for balances.

### Load Generator
- Produces deterministic synthetic users, wallets, transfers, and event streams.
- Supports configurable request rate, concurrency, duration, and payload distribution.
- Produces machine-readable summaries and latency/error metrics.
- Never targets external or production endpoints by default.

## 30. Technology choices and library recommendations

Use these as the default stack unless compatibility testing reveals a concrete issue.

### Runtime and workspace
- Bun: runtime, package manager, scripts, workspaces, and `bun:test`.
- TypeScript: strict mode, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` where practical.
- `tsc --noEmit`: independent type-checking in CI and local verification.

### HTTP and validation
- Elysia for lightweight, high-performance service APIs with native Bun support. Use its TypeScript-first route definitions, lifecycle hooks, plugins, and OpenAPI integration where appropriate.
- Zod for request, environment, and event-schema validation.
- OpenAPI generation from validated route schemas where practical.
- Keep contracts in a shared package with explicit versioning.

### PostgreSQL and ORM
- PostgreSQL as the transactional database.
- Drizzle ORM and Drizzle Kit for schema, typed queries, and migrations.
- Use database constraints, indexes, foreign keys, and explicit transactions.
- Use raw SQL only where it provides a measurable advantage and document it.
- Use a separate database/schema per service boundary where feasible; do not let every service freely mutate every other service's tables.
- Prefer a transactional outbox table owned by the service that writes the corresponding business transaction.

### Redis
- Redis for cache, short-lived idempotency coordination where appropriate, rate limits, ephemeral state, and stream fan-out support if justified.
- Prefer the official `redis` client or `ioredis`; choose one after testing Bun compatibility.
- Redis data must be disposable or reconstructible unless explicitly documented otherwise.
- Demonstrate cache invalidation and behavior when Redis is unavailable.
- Do not rely on Redis locks as the only protection for financial invariants.

### Kafka
- Apache Kafka in KRaft mode for local development; no ZooKeeper.
- Use KafkaJS as the initial TypeScript client candidate, after a real Bun compatibility smoke test.
- If the selected client is incompatible or unstable under Bun, evaluate a maintained alternative and document the trade-off.
- Define topic names, partition keys, retention, consumer groups, retry topics, and dead-letter topics.
- Use stable event keys to preserve per-aggregate ordering where required.
- Implement at-least-once processing with idempotent consumers.
- Do not claim end-to-end exactly-once semantics unless the implementation proves the full transaction boundary.
- Include schema versioning and backward-compatible event evolution.

### DynamoDB
- DynamoDB Local for local development; do not require AWS credentials or a cloud account.
- AWS SDK for JavaScript v3 DynamoDB client/document client.
- Use DynamoDB for analytics projections, high-volume keyed lookups, or time-bucketed event summaries.
- Define partition and sort keys based on actual access patterns.
- Demonstrate pagination, conditional writes, TTL where appropriate, and hot-partition avoidance.
- Document the difference between DynamoDB Local behavior and managed AWS DynamoDB behavior.

### Streaming
- WebSocket for bidirectional live updates when client interaction requires it.
- SSE for one-way server-to-client event streaming where it is simpler.
- Kafka remains the internal event backbone; do not use WebSocket connections as a replacement for durable messaging.
- Implement heartbeats, reconnect behavior, event IDs/cursors, bounded queues, and backpressure.
- Test slow consumers and dropped connections.
- Keep the streaming layer horizontally scalable; do not rely on in-memory process state for durable replay.

### Observability
- Pino for structured JSON logging.
- OpenTelemetry SDK and instrumentation for traces and metrics.
- Prometheus for scraping service metrics.
- Grafana for local dashboards.
- Propagate trace ID, request ID, and event correlation ID across HTTP and Kafka boundaries.
- Expose latency histograms, request counts, error rates, queue lag, consumer failures, and active stream connections.
- Never log passwords, tokens, full secrets, or sensitive user payloads.

### Testing and quality
- `bun:test` for unit and integration tests.
- Zod contract tests for event payloads.
- Testcontainers for isolated integration dependencies only if its Bun/Windows behavior is verified; Docker Compose services are an acceptable alternative.
- ESLint or Biome for linting/formatting; choose one primary formatter/linter and avoid overlapping configuration.
- `tsc --noEmit` for type checking.
- k6 for HTTP and WebSocket load tests.
- Use deterministic seeded data and reproducible scenarios.

Do not add every library blindly. Verify maintenance status, Bun compatibility, Windows development experience, and license before adoption. Record major choices in Architecture Decision Records.

## 31. Docker Compose infrastructure

Create a root-level Compose setup for the local infrastructure.

Expected services:
- PostgreSQL.
- Redis.
- Kafka in KRaft mode.
- DynamoDB Local.
- Prometheus.
- Grafana.
- Optional Kafka UI only if it adds practical value.
- Optional k6 container/profile for load testing.

Requirements:
- Pin image tags; avoid `latest`.
- Use named volumes for persistent services where persistence is needed.
- Add healthchecks where supported.
- Use an isolated Docker network.
- Publish only the ports needed by local development.
- Bind host-facing ports to localhost where practical.
- Configure resource limits or document expected resource usage.
- Provide Compose profiles for optional observability/load-test services if that simplifies startup.
- Keep credentials local and non-production.
- Provide `.env.example` with safe development defaults.
- Do not overwrite an existing `.env`.
- Ensure all services can be started and stopped without deleting data.
- Never use `docker compose down -v` in routine scripts.
- Document how to reset only disposable test data, with explicit confirmation and safeguards.

Use a Kafka distribution that runs in KRaft mode and is suitable for local development. Verify advertised listeners for both host-run Bun services and containers; Kafka listener misconfiguration must be covered by a smoke test.

## 32. Database architecture and consistency patterns

Implement and document these patterns as working examples:

1. **Database per service boundary:** each service owns its tables and migrations. Cross-service reads happen through APIs or projections, not arbitrary joins across service databases.
2. **Double-entry ledger:** immutable entries, balanced debits/credits, transaction boundaries, and auditability.
3. **Transactional outbox:** persist business changes and outgoing event records in one PostgreSQL transaction.
4. **Outbox relay:** publish pending outbox events to Kafka with retries and safe handling of duplicate publication.
5. **Idempotent consumers:** store processed event IDs or idempotency records and make repeated delivery safe.
6. **Saga/process orchestration:** model multi-step transfer workflow with explicit states, timeouts, retries, and compensating actions where required. Do not use compensation to rewrite posted ledger history.
7. **CQRS projection:** build read-optimized views asynchronously from events; document eventual consistency and rebuild procedure.
8. **Cache-aside:** use Redis for selected read paths, with bounded TTL and explicit invalidation strategy.
9. **Dead-letter handling:** route poison messages to a DLQ with reason, metadata, and replay procedure.
10. **Backpressure:** bound queues and concurrency; do not allow unbounded memory growth.
11. **Retry policy:** exponential backoff with jitter, retry limits, and distinction between transient and permanent errors.
12. **Schema evolution:** version event contracts and test compatibility between producers and consumers.

Do not force event sourcing onto every table. Use event-driven integration and an immutable ledger where the domain benefits from them; use ordinary relational state for the rest.

## 33. High-load and fault-testing requirements

The project must include real terminal commands for repeatable tests. A command such as `bun run load:100k` must run a defined scenario, not merely print a message.

### Required load profiles

- Smoke: small request count to validate the environment.
- Baseline: representative moderate load.
- Stress: progressively increase concurrency until service degradation is observed.
- Spike: sudden increase in arrival rate.
- Soak: sustained load for an extended period to detect leaks and queue growth.
- Stream fan-out: many concurrent streaming clients and event delivery.
- Kafka consumer lag: producer rate higher than consumer rate, then recovery.
- Dependency failure: Redis/Kafka/DynamoDB unavailable or delayed, where safe to simulate.

### 100,000-request scenario

Provide a command similar to:

```powershell
bun run load:100k
```

It must:
- Generate exactly 100,000 completed HTTP iterations for the selected scenario, unless the run is interrupted or fails early.
- Make concurrency and request-rate settings explicit and configurable.
- Use seeded synthetic data.
- Avoid duplicate side effects by generating unique idempotency keys.
- Report total iterations, successful requests, failed requests, requests per second, p50/p90/p95/p99 latency, timeout count, and error breakdown.
- Capture service resource and Kafka consumer-lag metrics where available.
- Save a timestamped machine-readable JSON summary and a concise terminal report.
- Return a non-zero exit code when configured failure thresholds are exceeded.
- Clearly distinguish completed iterations from retries and individual HTTP attempts.
- Never run against production or an arbitrary URL. Require an explicit local target and validate that it resolves to a local development endpoint.

Use k6 for load generation. A Bun script may wrap k6, validate the target, and select the scenario. If k6 is not available, fail with installation/run instructions rather than silently substituting a weak test.

### Suggested additional commands

Provide verified scripts such as:
- `bun run test`
- `bun run test:unit`
- `bun run test:integration`
- `bun run typecheck`
- `bun run lint`
- `bun run db:up`
- `bun run db:status`
- `bun run infra:up`
- `bun run infra:down`
- `bun run load:smoke`
- `bun run load:100k`
- `bun run load:stress`
- `bun run load:stream`

Only add scripts that are actually implemented and tested.

### Reliability tests

Add automated tests for:
- duplicate idempotency key;
- duplicate Kafka event delivery;
- out-of-order events;
- transient database failure;
- Kafka broker restart;
- Redis unavailable;
- DynamoDB Local unavailable;
- consumer crash and restart;
- dead-letter routing;
- outbox relay restart;
- slow streaming client;
- disconnected and reconnecting client;
- partial failure during a multi-step workflow;
- recovery and projection rebuild.

Tests must assert invariants, not just HTTP status codes. For example, a transfer must never create an unbalanced ledger, even when requests are duplicated or a worker crashes.

## 34. Architecture documentation and operational runbooks

Create:
- `docs/architecture/overview.md`
- `docs/architecture/data-flow.md`
- `docs/architecture/event-catalog.md`
- `docs/architecture/database-design.md`
- `docs/architecture/failure-modes.md`
- `docs/architecture/load-testing.md`
- `docs/runbooks/local-development.md`
- `docs/runbooks/kafka-recovery.md`
- `docs/runbooks/database-recovery.md`
- `docs/runbooks/load-testing.md`
- `docs/adr/` with decisions for Bun, Drizzle, Kafka, Redis, DynamoDB, and streaming transport.

Documentation must explain:
- service ownership and boundaries;
- synchronous vs asynchronous communication;
- authoritative data stores;
- event schemas and partition keys;
- delivery guarantees and idempotency;
- consistency and failure semantics;
- local startup/shutdown;
- migrations and seed data;
- test execution;
- load-test interpretation;
- known limitations of local emulators.

Include Mermaid diagrams where they clarify architecture and sequence flows.

## 35. Migration and implementation sequence

Do not attempt to build the entire distributed system in one uncontrolled change.

Implement in bounded milestones:

### Milestone A — Branch and foundation
- Verify clean Git state and create `dev-bun`.
- Set up Bun workspace and strict TypeScript.
- Establish lint, formatting, typecheck, and test scripts.
- Add Docker Compose for PostgreSQL, Redis, Kafka, and DynamoDB Local.
- Add healthchecks and infrastructure smoke tests.
- Document local startup.

### Milestone B — Transactional core
- Implement Accounts, Transfers, and Ledger boundaries.
- Add Drizzle schemas and migrations.
- Implement double-entry ledger and atomic transfer behavior.
- Add idempotency and domain-level tests.
- Verify balance invariants under concurrent requests.

### Milestone C — Event-driven integration
- Add transactional outbox and Kafka relay.
- Add versioned event contracts and idempotent consumers.
- Add retry and dead-letter handling.
- Add consumer lag and relay metrics.

### Milestone D — Distributed read models
- Add Redis cache/rate limiting.
- Add DynamoDB Local projection with documented access patterns.
- Add CQRS read model and projection rebuild.
- Verify eventual consistency and recovery.

### Milestone E — Streaming and observability
- Implement WebSocket/SSE notification stream.
- Add reconnect, cursor, heartbeat, backpressure, and slow-client handling.
- Add OpenTelemetry, Prometheus, and Grafana.
- Verify trace propagation across HTTP and Kafka.

### Milestone F — Load and resilience lab
- Add k6 smoke, baseline, stress, spike, soak, and streaming scenarios.
- Implement `bun run load:100k`.
- Add fault-injection scenarios and recovery tests.
- Capture a baseline report with environment specifications and measured results.

### Milestone G — Final engineering review
- Review service boundaries and dependency direction.
- Review all schema migrations and indexes.
- Review secret handling and Docker exposure.
- Run all unit, integration, contract, type, lint, and load smoke tests.
- Document known bottlenecks and limitations.
- Do not claim production readiness based only on local load tests.

## 36. Acceptance criteria for dev-bun

The `dev-bun` track is accepted only when:

- The original branch remains unchanged by this work.
- The new branch is named exactly `dev-bun`.
- Application source is TypeScript and runs under Bun.
- Bun workspace scripts and lockfile are reproducible.
- Drizzle owns PostgreSQL schema and migrations.
- PostgreSQL, Redis, Kafka, and DynamoDB Local start locally through Docker Compose.
- Services have explicit ownership and do not share mutable tables indiscriminately.
- Transfers preserve double-entry ledger invariants under concurrency and duplicate requests.
- Outbox publication and consumers tolerate duplicate delivery.
- Kafka retry/DLQ behavior is demonstrated.
- Redis failure does not corrupt authoritative business data.
- DynamoDB projection can be rebuilt from events.
- Streaming supports reconnect and bounded backpressure.
- Observability shows request latency, errors, consumer lag, and stream connections.
- `bun run load:100k` performs the actual 100,000-iteration scenario against a validated local target and produces a report.
- Automated tests cover critical failure modes.
- Documentation includes architecture diagrams, local setup, operational runbooks, and measured load-test results.
- No production credentials, real financial data, or external payment integrations are introduced.
- No unsupported claim of exactly-once processing or production readiness is made.

## 37. Instructions for the autonomous agent working on dev-bun

Treat this as a separate project track from the legacy CLI repair tasks.

At the beginning of each run:
1. Read this section and `AGENT_PROGRESS.md`.
2. Verify the current branch is `dev-bun`.
3. Verify the working tree and identify user changes.
4. Confirm Docker and required dependencies before infrastructure work.
5. Select one bounded milestone task.
6. Implement, test, and record evidence.
7. Update `AGENT_PROGRESS.md` with milestone, completed work, changed files, test results, blockers, and next task.

If the current branch is not `dev-bun`, do not make changes to the legacy branch. If Git state is dirty or unexpected, stop and report it.

Do not build all services as empty scaffolds. Each service must have working behavior, tests, observability, and a documented reason to exist before the next milestone begins.

Do not optimize for an impressive technology list. Optimize for demonstrable correctness under concurrency, retries, partial failures, load, and recovery.


---

## Priority 7 — Test Coverage, Integration Scenarios, and User Journeys

### Objective

Improve confidence in the existing Bun + Elysia distributed financial systems lab by testing complete business workflows, not only isolated functions or individual HTTP endpoints.

This section applies exclusively to `console-app-cli` on the `dev-bun` track. Preserve the existing Bun, Elysia, TypeScript, PostgreSQL, Drizzle, Kafka, Redis, DynamoDB Local, outbox, analytics, and SSE architecture. Do not introduce Moleculer or replace the current architecture.

The work must include:
- focused unit tests for weakly covered packages;
- integration tests for interactions between packages and infrastructure;
- end-to-end user journeys built around realistic use cases;
- failure and recovery scenarios that assert financial and messaging invariants.

### 38. Audit and improve weak unit-test coverage

Start by inspecting the current source and test coverage. Confirm the actual coverage gaps before adding tests. Pay particular attention to:

#### `packages/shared`
Cover:
- shared validation and parsing utilities;
- common error types and error mapping;
- ID, timestamp, currency, amount, and pagination handling where implemented;
- boundary values, empty values, malformed values, and unexpected input;
- serialization/deserialization and shared contracts;
- deterministic behavior and consistent error results.

#### `packages/analytics` and `apps/analytics-worker`
Cover:
- event-to-projection mapping;
- aggregation and counter calculations;
- duplicate event handling;
- out-of-order event handling where ordering is relevant;
- conditional writes and idempotency;
- malformed or unsupported event versions;
- partial failures during projection updates;
- projection rebuild and replay behavior;
- eventual-consistency expectations.

#### `packages/messaging`
Cover:
- producer and consumer behavior;
- event serialization and schema validation;
- retry policy and backoff boundaries;
- transient versus permanent errors;
- duplicate delivery and idempotent processing;
- dead-letter routing;
- consumer shutdown and restart behavior;
- broker disconnect/reconnect behavior;
- correlation IDs and message metadata propagation.

Also inspect other packages for critical uncovered business logic. Do not restrict the audit to these three packages if additional high-risk gaps are found.

### 39. Add integration tests across package and infrastructure boundaries

Integration tests must verify actual interactions, not merely mock every dependency. Use the project's Docker Compose infrastructure for PostgreSQL, Kafka, Redis, and DynamoDB Local where the scenario requires them.

Required coverage:
- API gateway to transfer/account services and PostgreSQL;
- transfer transaction to ledger entries and outbox records;
- outbox relay to Kafka;
- Kafka consumer to analytics projection;
- Redis behavior on cache/idempotency/rate-limit paths that actually exist;
- DynamoDB projection writes and reads;
- SSE notification delivery and cursor replay;
- graceful handling of unavailable dependencies.

Use mocks only for isolated unit tests or when a dependency cannot reasonably be controlled in an integration test. Clearly label mocked tests versus tests using real local infrastructure.

Every integration test must:
- use deterministic fixtures and unique test identifiers;
- run against a positively identified dedicated test database and local infrastructure;
- avoid production or unknown endpoints;
- clean up only data created by that test;
- close database, Kafka, Redis, HTTP, and stream resources;
- avoid relying on test execution order;
- assert persisted state and emitted events, not only response status codes.

### 40. Implement end-to-end User Journey tests

Create a dedicated test area such as `tests/journeys/`. Organize tests by business use case rather than by source file or internal package.

A User Journey is a sequence of user-visible actions and asynchronous system effects across the API, database, event pipeline, workers, projections, and streaming layer. Reuse the real application entry points and local infrastructure wherever practical.

Implement at least the following journeys.

#### Journey A — Account and wallet lifecycle
1. Create a test user/account using the supported API.
2. Create or obtain the user's wallet.
3. Verify the account and wallet are persisted.
4. Verify the initial balance and currency.
5. Verify the expected account lifecycle event is produced and consumed, if implemented.
6. Verify the resulting read model or analytics projection where applicable.

Assertions:
- ownership and account relationships are correct;
- initial balances are exact;
- no duplicate account or wallet is created by a repeated request;
- invalid input does not create partial records.

#### Journey B — Successful transfer between two users
1. Create two independent test users/accounts and wallets.
2. Ensure wallet A has 1,000 units and wallet B has 500 units using the supported funding/test-fixture mechanism.
3. Submit a transfer of 300 units from A to B.
4. Verify the API result and transfer status.
5. Verify A has 700 units and B has 800 units.
6. Verify the ledger contains the corresponding debit and credit entries.
7. Verify the ledger transaction is balanced.
8. Verify the outbox record is persisted.
9. Wait for the relay and consumer pipeline using bounded polling, not arbitrary long sleeps.
10. Verify the expected Kafka event was processed and analytics projections were updated.
11. Verify the notification stream receives the relevant event if the transfer is meant to be streamed.

Assertions:
- the transfer is applied exactly once to authoritative balances;
- debit and credit totals balance;
- no partial ledger transaction is visible;
- asynchronous projections converge to the expected state within a defined timeout;
- correlation and causation identifiers remain traceable across the flow.

#### Journey C — Insufficient funds
1. Create a wallet with a known balance, for example 100 units.
2. Attempt to transfer 150 units.
3. Verify the request is rejected with the documented domain/API error.
4. Verify source and destination balances remain unchanged.
5. Verify no posted ledger entries or successful transfer event were created.
6. Verify no analytics projection incorrectly reports a successful transfer.

Assertions:
- rejected transfers do not mutate authoritative financial state;
- no unbalanced or orphan ledger entries are created;
- failure state and error response are consistent.

#### Journey D — Idempotent retry after duplicate client request
1. Submit a valid transfer with an idempotency key.
2. Save the first response and resulting persisted state.
3. Submit the same request again with the same key and identical payload.
4. Verify the response follows the documented idempotency contract.
5. Verify balances, transfer records, ledger entries, outbox events, and projections were not duplicated.
6. Reuse the same key with a different payload and verify the documented conflict behavior.

Assertions:
- the same logical request has one financial effect;
- a conflicting reuse of an idempotency key cannot silently execute a different transfer;
- retry behavior remains correct after the original response is lost or the client retries.

#### Journey E — Transaction history and transaction details
1. Create at least two users with separate wallets.
2. Execute several successful and rejected transfer attempts with known timestamps and amounts.
3. Request transaction history for each user through the supported API.
4. Verify records, direction, amount, currency, status, and timestamps.
5. Verify ordering and pagination across multiple pages.
6. Verify supported filters, such as date range, status, or wallet, if implemented.
7. Request transaction details by ID.
8. Attempt to access another user's transaction using the second user's identity.

Assertions:
- history contains the correct transactions and no unrelated records;
- pagination has no missing or duplicated records across pages;
- ordering is deterministic when timestamps are equal;
- debit/credit direction is correct for each owner;
- one user cannot read another user's private transaction details or history;
- rejected operations appear only according to the documented history contract.

Do not invent authentication or authorization behavior that the current application does not implement. If user identity is currently represented by a local test identity, exercise that existing mechanism and document its limitations.

#### Journey F — Concurrent transfers and financial invariants
1. Prepare wallets with deterministic balances.
2. Submit concurrent transfers that compete for the same source balance.
3. Include duplicate requests and distinct idempotency keys.
4. Verify final balances and all transfer outcomes.
5. Verify the ledger remains balanced and no wallet is overdrawn unless overdrafts are explicitly supported.

Assertions:
- database transaction isolation and locking preserve financial invariants;
- concurrent requests cannot spend the same funds twice;
- each accepted transfer has exactly one corresponding balanced ledger effect;
- rejected transfers do not leave partial state.

#### Journey G — SSE connection, disconnect, and replay
1. Connect a test client to the user's notification stream.
2. Execute a transfer that should generate a notification.
3. Verify the connected client receives the expected event and event ID.
4. Disconnect the client.
5. Execute additional events while disconnected.
6. Reconnect using the last received cursor/event ID.
7. Verify missed events are replayed in the documented order.
8. Verify already acknowledged events are not incorrectly replayed as new events.
9. Exercise an invalid, expired, or unknown cursor according to the documented contract.

Assertions:
- event ordering and cursor semantics are correct;
- replay does not silently skip events;
- duplicate delivery is handled according to the documented at-least-once semantics;
- a slow or disconnected client does not cause unbounded memory growth or block financial operations.

#### Journey H — Outbox, Kafka, and worker failure recovery
1. Initiate a business operation that writes an outbox event.
2. Simulate relay interruption or Kafka unavailability at a controlled point.
3. Verify the committed business transaction and outbox record remain durable.
4. Restore the dependency and restart the relay.
5. Verify the pending event is eventually published.
6. Deliver the same event more than once to the consumer.
7. Verify the consumer remains idempotent.
8. Verify the resulting projection is correct and no duplicate financial effect occurs.
9. Exercise a poison/invalid event and verify retry exhaustion and dead-letter behavior where implemented.

Assertions:
- outbox records are not lost after process or broker failure;
- retries are bounded and observable;
- duplicate event delivery does not corrupt projections;
- permanent failures are visible and recoverable through the documented DLQ procedure.

#### Journey I — Analytics projection rebuild
1. Create a deterministic sequence of accounts and transfers.
2. Wait until the analytics projection reaches the expected state.
3. Trigger the supported projection rebuild/replay procedure in an isolated test environment.
4. Verify the rebuilt projection matches the expected totals and transaction counts.
5. Repeat event delivery where relevant.
6. Verify rebuilding does not modify authoritative PostgreSQL balances or ledger history.

Assertions:
- PostgreSQL ledger/account state remains the source of truth;
- replay produces deterministic projection results;
- duplicate events do not inflate aggregates;
- projection rebuild is safe and repeatable.

### 41. Test organization and execution commands

Use the existing Bun test setup and naming conventions. Add a dedicated journey command, for example:

```powershell
bun run test:unit
bun run test:integration
bun run test:journeys
bun run test
```

Only add scripts that are implemented and verified. If the current test runner needs a small change to support test selection, make the change without breaking existing commands.

Recommended organization:

```text
tests/
  unit/
  integration/
  journeys/
    account-lifecycle.test.ts
    successful-transfer.test.ts
    insufficient-funds.test.ts
    idempotency-retry.test.ts
    transaction-history.test.ts
    concurrent-transfers.test.ts
    sse-reconnect-replay.test.ts
    outbox-recovery.test.ts
    analytics-rebuild.test.ts
  fixtures/
  helpers/
```

Adapt filenames and structure to the existing repository. Do not duplicate helpers or create empty placeholder tests.

### 42. Coverage reporting and quality gates

- Produce a coverage report for unit, integration, and journey tests where supported by Bun.
- Report statements, branches, functions, and lines separately.
- Identify uncovered high-risk code paths in shared, analytics, and messaging.
- Prioritize branch coverage for validation, error handling, retries, idempotency, and recovery logic.
- Do not inflate coverage with meaningless assertions or tests that only execute code without checking behavior.
- Do not impose an arbitrary global percentage if it would encourage shallow tests.
- Set explicit, achievable coverage targets for the identified weak packages after measuring the baseline.
- Critical financial invariants and failure paths must have direct assertions even if the overall percentage is already high.
- Keep test reports reproducible and record the exact command and environment used.

### 43. Acceptance criteria

This priority is complete only when:

- A baseline coverage report exists and the weak areas are identified from actual measurements.
- Unit tests cover important branches in shared, analytics, and messaging.
- Integration tests exercise real local infrastructure for the boundaries they claim to test.
- The dedicated `tests/journeys/` suite covers all applicable journeys listed above.
- Transaction history verifies ownership isolation, ordering, pagination, and correct transaction direction.
- Successful, rejected, duplicated, and concurrent transfers preserve financial invariants.
- Outbox/Kafka recovery and duplicate delivery are verified.
- SSE reconnect and cursor replay are verified.
- Analytics projections can be rebuilt and reconciled against authoritative data.
- Tests use isolated deterministic data and cannot accidentally target production or an unknown database.
- All created connections, consumers, servers, and streams are closed after tests.
- Unit, integration, journey, typecheck, and lint commands have been executed; actual results are recorded.
- `AGENT_PROGRESS.md` records completed work, changed files, exact test results, remaining gaps, and the next task.
- No unrelated architecture rewrite or technology substitution was introduced.
