import { execSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { closeRedis } from "@lab/accounts";
import {
  DiagnosticsSampler,
  adminDatabaseUrl,
  ensureDataset,
  formatTable,
  maximum,
  mean,
  parseArgs,
  percentile,
  pgStatementsTotalMs,
  poolMax,
  resetDataset,
  resetPgStatements,
  sleep,
  summarizeDiagnostics,
  validateInvariants,
  type BenchMode,
  type Observation,
  type Variant,
  type VariantId,
} from "./common";
import { BunSqlOptimizedVariant } from "./variants/bunsql-optimized";
import { BunSqlVariant } from "./variants/bunsql";
import { DrizzleVariant } from "./variants/drizzle";
import { HttpVariant } from "./variants/http";

const options = parseArgs(Bun.argv.slice(2));
const admin = new Bun.SQL(adminDatabaseUrl(), { max: poolMax() });

function gitCommit(): string {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

const commit = gitCommit();
const poolerPort = process.env.LAB_BENCH_POOLER_PORT;
const poolerMode = process.env.LAB_BENCH_POOLER_MODE ?? "direct";

const POOL_COLUMNS = [
  "database",
  "user",
  "cl_active",
  "cl_waiting",
  "cl_active_cancel_req",
  "cl_waiting_cancel_req",
  "sv_active",
  "sv_active_cancel",
  "sv_being_canceled",
  "sv_idle",
  "sv_used",
  "sv_tested",
  "sv_login",
  "maxwait",
  "maxwait_us",
  "pool_mode",
] as const;

async function poolerShow(command: string): Promise<string[]> {
  if (!poolerPort) return [];
  const child = Bun.spawn(
    [
      "docker",
      "exec",
      "-e",
      `PGPASSWORD=${process.env.LAB_POSTGRES_PASSWORD ?? "lab"}`,
      "lab-postgres",
      "psql",
      "-h",
      "pgbouncer",
      "-p",
      poolerPort,
      "-U",
      process.env.LAB_POSTGRES_USER ?? "lab",
      "-d",
      "pgbouncer",
      "-At",
      "-F",
      "|",
      "-c",
      command,
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, PGPASSWORD: process.env.LAB_POSTGRES_PASSWORD ?? "lab" },
    },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`pgbouncer ${command} failed: ${stderr.trim()}`);
  return stdout
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function parsePoolRows(lines: string[]): Array<Record<string, string>> {
  return lines.map((line) => {
    const values = line.split("|");
    return Object.fromEntries(POOL_COLUMNS.map((name, index) => [name, values[index] ?? ""]));
  });
}

async function collectPoolerStats(): Promise<Record<string, unknown>> {
  if (!poolerPort) return { enabled: false, mode: poolerMode };
  const [poolLines, serverLines, clientLines] = await Promise.all([
    poolerShow("show pools"),
    poolerShow("show servers"),
    poolerShow("show clients"),
  ]);
  const pools = parsePoolRows(poolLines);
  return {
    enabled: true,
    mode: poolerMode,
    port: poolerPort,
    clWaiting: pools.reduce((sum, row) => sum + Number(row.cl_waiting ?? 0), 0),
    maxwaitSeconds: maximum(pools.map((row) => Number(row.maxwait ?? 0))),
    poolModes: [...new Set(pools.map((row) => row.pool_mode).filter(Boolean))],
    pools,
    poolsRaw: poolLines,
    serversRaw: serverLines,
    clientsRaw: clientLines,
  };
}

async function backendCount(): Promise<number> {
  const [row] = await admin.unsafe(
    `select count(*)::int as n from pg_stat_activity where datname = 'lab_dev'`,
  );
  return Number(row?.n ?? 0);
}

async function deadlockCount(): Promise<number> {
  const [row] = await admin.unsafe(
    `select deadlocks::int as n from pg_stat_database where datname = 'lab_dev'`,
  );
  return Number(row?.n ?? 0);
}

async function waitForBackendBaseline(baseline: number, timeoutMs = 30000): Promise<number> {
  const started = performance.now();
  let count = await backendCount();
  while (count > baseline + 2 && performance.now() - started < timeoutMs) {
    await sleep(100);
    count = await backendCount();
  }
  return count;
}

function createVariant(id: VariantId): Variant | undefined {
  if (id === "drizzle") return new DrizzleVariant(options.amountMinor);
  if (id === "bunsql") return new BunSqlVariant(options.amountMinor);
  if (id === "bunsql-optimized") return new BunSqlOptimizedVariant(options.amountMinor);
  if (id === "http") return new HttpVariant(options.amountMinor);
  return undefined;
}

function rotate<T>(values: T[], offset: number): T[] {
  if (values.length === 0) return [];
  const index = offset % values.length;
  return [...values.slice(index), ...values.slice(0, index)];
}

async function runOperations(
  variant: Variant,
  total: number,
  concurrency: number,
  mode: BenchMode,
  label: string,
): Promise<{ observations: Observation[]; elapsedMs: number }> {
  const observations: Observation[] = [];
  let next = 0;
  const start = performance.now();
  const pairs = Math.max(1, Math.floor(wallets.length / 2));

  const workers = Array.from({ length: concurrency }, async (_unused, workerIndex) => {
    while (true) {
      const opIndex = next;
      next += 1;
      if (opIndex >= total) return;

      if (mode === "controlled") {
        const due = start + opIndex * (1000 / options.rate);
        const delay = due - performance.now();
        if (delay > 0) await sleep(delay);
      }

      const pairIndex = options.hotWallet ? 0 : workerIndex % pairs;
      const sourceWalletId = wallets[pairIndex * 2];
      const destinationWalletId = wallets[pairIndex * 2 + 1];
      if (!sourceWalletId || !destinationWalletId) throw new Error("benchmark wallets missing");

      const operationStart = performance.now();
      try {
        const outcome = await variant.run({
          opIndex,
          sourceWalletId,
          destinationWalletId,
          idempotencyKey: `bench:${options.runId}:${label}:${opIndex}`,
          transferId: `btr_${crypto.randomUUID()}`,
          correlationId: `bench_${options.runId}_${label}_${opIndex}`,
        });
        observations.push({
          totalMs: performance.now() - operationStart,
          acquireMs: outcome.acquireMs,
          roundTripMs: outcome.roundTripMs,
          transactionMs: outcome.transactionMs,
          state: outcome.state,
          ok: outcome.state === "posted",
        });
      } catch (error) {
        observations.push({
          totalMs: performance.now() - operationStart,
          acquireMs: 0,
          roundTripMs: 0,
          transactionMs: 0,
          state: "error",
          ok: false,
          error: (error as Error).message,
        });
      }
    }
  });

  await Promise.all(workers);
  return { observations, elapsedMs: performance.now() - start };
}

const reports: Array<Record<string, unknown>> = [];
const rows: Array<Record<string, string | number>> = [];
const invalidRuns: string[] = [];
let wallets: string[] = [];
let baselineBackends = 0;
let lockClient: any;

async function main(): Promise<void> {
  await mkdir(options.outDir, { recursive: true });

  lockClient = await admin.reserve();
  await lockClient.unsafe("select pg_advisory_lock(hashtext($1))", [`bench:${options.runId}`]);
  wallets = await ensureDataset(admin, options.wallets, options.runId);
  baselineBackends = await backendCount();

  const runtime = {
    gitCommit: commit,
    bunVersion: Bun.version,
    runId: options.runId,
    poolMax: poolMax(),
    baselineBackends,
    sampleIntervalMs: options.sampleIntervalMs,
    poolerPort: poolerPort ?? null,
    poolerMode,
  };

  for (const mode of options.modes) {
    for (const concurrency of options.concurrency) {
      for (let round = 0; round < options.rounds; round += 1) {
        for (const variantId of rotate(options.variants, round)) {
          const variant = createVariant(variantId);
          if (!variant) continue;
          const label = `${options.runId}-${mode}-c${concurrency}-r${round}-${variantId}`;

          try {
            await resetDataset(admin, options.runId);
            if (options.warmup > 0) {
              await runOperations(variant, options.warmup, concurrency, "max", `warmup-${label}`);
            }
            await resetDataset(admin, options.runId);

            const backendsBeforeVariant = await backendCount();
            const deadlocksBeforeVariant = await deadlockCount();
            const sampler = new DiagnosticsSampler(options.sampleIntervalMs);
            await sampler.start();
            await resetPgStatements();
            const { observations, elapsedMs } = await runOperations(
              variant,
              options.iterations,
              concurrency,
              mode,
              label,
            );
            const samples = await sampler.stop();
            const deadlocksAfterVariant = await deadlockCount();
            const poolerStats = await collectPoolerStats();
            const statementMs = await pgStatementsTotalMs();
            const rawInvariants = await validateInvariants(
              admin,
              options.amountMinor,
              options.wallets,
              options.runId,
            );

            const posted = observations.filter((observation) => observation.state === "posted");
            const failedTransfers = observations.filter(
              (observation) => observation.state === "failed",
            );
            const idempotentResponses = observations.filter(
              (observation) => observation.state === "idempotent",
            );
            const thrownErrors = observations.filter((observation) => observation.state === "error");
            const invariants = {
              ...rawInvariants,
              postedMatchesIterations: Number(rawInvariants.posted ?? 0) === observations.length,
              ok:
                rawInvariants.ok &&
                posted.length === observations.length &&
                failedTransfers.length === 0 &&
                idempotentResponses.length === 0 &&
                thrownErrors.length === 0 &&
                Number(rawInvariants.posted ?? 0) === observations.length,
            };
            if (!invariants.ok) invalidRuns.push(label);

            const totals = observations.map((observation) => observation.totalMs);
            const statementPerOp = statementMs / Math.max(1, posted.length);
            const acquireValues = posted.map((observation) => observation.acquireMs);
            const roundTripValues = posted.map((observation) => observation.roundTripMs);
            const transactionValues = posted.map((observation) => observation.transactionMs);
            const appOverhead = Math.max(
              0,
              mean(totals) - mean(acquireValues) - mean(roundTripValues),
            );
            const postedOpsPerSec = posted.length / (elapsedMs / 1000);
            const attemptedOpsPerSec = observations.length / (elapsedMs / 1000);
            const p50 = percentile(totals, 50);
            const p95 = percentile(totals, 95);
            const p99 = percentile(totals, 99);
            const acquireMean = mean(acquireValues);
            const roundTripMean = mean(roundTripValues);
            const transactionMean = mean(transactionValues);

            const diagnostics: Record<string, unknown> = {
              ...summarizeDiagnostics(samples),
              deadlocks: Math.max(0, deadlocksAfterVariant - deadlocksBeforeVariant),
              deadlocksCumulative: deadlocksAfterVariant,
              systemWideSqlTimeMs: statementMs,
            };
            const report: Record<string, unknown> = {
              variant: variantId,
              mode,
              concurrency,
              round,
              label,
              runtime,
              options: {
                iterations: options.iterations,
                warmup: options.warmup,
                warmupIncluded: false,
                rate: options.rate,
                wallets: options.wallets,
                amountMinor: options.amountMinor.toString(),
                hotWallet: options.hotWallet,
                poolMax: poolMax(),
              },
              operationsAttempted: observations.length,
              postedResponses: posted.length,
              failedTransfers: failedTransfers.length,
              idempotentResponses: idempotentResponses.length,
              thrownErrors: thrownErrors.length,
              errorSamples: thrownErrors.slice(0, 5).map((observation) => observation.error),
              elapsedSeconds: elapsedMs / 1000,
              attemptedOpsPerSec,
              postedOpsPerSec,
              latencyMs: {
                p50,
                p95,
                p99,
              },
              acquireMs: {
                mean: acquireMean,
                p95: percentile(acquireValues, 95),
                max: maximum(acquireValues),
              },
              sqlRoundTripMs: {
                mean: roundTripMean,
                p95: percentile(roundTripValues, 95),
                max: maximum(roundTripValues),
              },
              transactionMs: {
                mean: transactionMean,
                p95: percentile(transactionValues, 95),
                max: maximum(transactionValues),
              },
              systemWideSqlTimeMsPerPostedOp: statementPerOp,
              appProcessingMs: appOverhead,
              eventLoopScope: "benchmark process only, not API gateway",
              pooler: poolerStats,
              diagnostics,
              poolIsolation: {
                baselineBackends,
                backendsBeforeVariant,
                maxObservedActive: diagnostics.maxActiveConnections,
              },
              invariants,
              samples,
            };

            await Bun.write(`${options.outDir}/${label}.json`, JSON.stringify(report, null, 2));
            reports.push(report);

            rows.push({
              variant: variantId,
              mode,
              conc: concurrency,
              r: round,
              posted_s: postedOpsPerSec.toFixed(2),
              p50: p50.toFixed(2),
              p95: p95.toFixed(2),
              p99: p99.toFixed(2),
              errors: thrownErrors.length,
              failed: failedTransfers.length,
              idem: idempotentResponses.length,
              acquire: acquireMean.toFixed(2),
              sql_rt: roundTripMean.toFixed(2),
              tx: transactionMean.toFixed(2),
              sys_sql: statementPerOp.toFixed(2),
              db_cpu: Number(diagnostics.dbCpuPercMean ?? 0).toFixed(1),
              conns: Number(diagnostics.maxActiveConnections ?? 0),
              ok: invariants.ok ? "yes" : "NO",
            });
            console.log(
              `${variantId.padEnd(16)} ${mode.padEnd(10)} c=${String(concurrency).padEnd(3)} ` +
                `r=${round} posted/s=${postedOpsPerSec.toFixed(2)} ` +
                `p95=${p95.toFixed(1)}ms ` +
                `acquire=${acquireMean.toFixed(1)}ms ` +
                `sql_rt=${roundTripMean.toFixed(1)}ms ` +
                `errors=${thrownErrors.length} invariants=${invariants.ok ? "ok" : "FAIL"}`,
            );
          } finally {
            await variant.close();
            const backendsAfterClose = await waitForBackendBaseline(baselineBackends);
            const isolated = backendsAfterClose <= baselineBackends + 2;
            console.log(
              `pool closed: ${variantId} backends=${backendsAfterClose}/${baselineBackends} isolated=${isolated}`,
            );
            if (!isolated) invalidRuns.push(`${label}:pool-not-isolated`);
            const report = reports.at(-1);
            if (report && report.label === label) {
              report.poolIsolation = {
                ...(report.poolIsolation as Record<string, unknown>),
                backendsAfterClose,
                isolated,
              };
              await Bun.write(`${options.outDir}/${label}.json`, JSON.stringify(report, null, 2));
            }
          }
        }
      }
    }
  }

  const summary = {
    runtime,
    options: {
      ...options,
      amountMinor: options.amountMinor.toString(),
    },
    reports,
  };
  await Bun.write(`${options.outDir}/summary.json`, JSON.stringify(summary, null, 2));
  console.log("\nComparison table");
  console.log(formatTable(rows));
  if (invalidRuns.length > 0) {
    console.error(`\nFAILED gates in ${invalidRuns.length} run(s): ${invalidRuns.join(", ")}`);
    process.exitCode = 1;
  }
}

try {
  await main();
} finally {
  if (lockClient) {
    await lockClient
      .unsafe("select pg_advisory_unlock(hashtext($1))", [`bench:${options.runId}`])
      .catch(() => undefined);
    lockClient.release();
  }
  await closeRedis().catch(() => undefined);
  await admin.close();
}
