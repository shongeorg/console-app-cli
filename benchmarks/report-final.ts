import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";

type Report = {
  variant: string;
  mode: string;
  concurrency: number;
  round: number;
  label: string;
  operationsAttempted: number;
  postedResponses: number;
  failedTransfers: number;
  idempotentResponses: number;
  thrownErrors: number;
  postedOpsPerSec: number;
  latencyMs: { p50: number; p95: number; p99: number };
  diagnostics: { deadlocks: number; deadlocksCumulative?: number };
  poolIsolation: { isolated: boolean };
  invariants: { ok: boolean; postedMatchesIterations: boolean };
  pooler: {
    enabled: boolean;
    clWaiting?: number;
    maxwaitSeconds?: number;
  };
};

type Stage = {
  name: string;
  file: string;
  expectedCells: number;
  expectsPooler: boolean;
};

const stages: Stage[] = [
  {
    name: "Direct A/B/C",
    file: "artifacts/benchmarks-matrix1/summary.json",
    expectedCells: 60,
    expectsPooler: false,
  },
  {
    name: "PgBouncer",
    file: "artifacts/benchmarks-pgbouncer/summary.json",
    expectedCells: 60,
    expectsPooler: true,
  },
  {
    name: "HTTP single replica",
    file: "artifacts/benchmarks-http-single/summary.json",
    expectedCells: 4,
    expectsPooler: false,
  },
  {
    name: "Nginx + 3 API replicas",
    file: "artifacts/benchmarks-http-nginx3-final/summary.json",
    expectedCells: 20,
    expectsPooler: true,
  },
];

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function fmt(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : "-";
}

function range(values: number[], digits = 1): string {
  if (values.length === 0) return "-";
  return `${fmt(Math.min(...values), digits)}–${fmt(Math.max(...values), digits)}`;
}

async function loadReports(stage: Stage): Promise<Report[]> {
  if (!existsSync(stage.file)) throw new Error(`missing summary: ${stage.file}`);
  return ((await Bun.file(stage.file).json()) as { reports: Report[] }).reports;
}

function deadlocksCell(reports: Report[]): string {
  const hasDelta = reports.some((report) => report.diagnostics.deadlocksCumulative !== undefined);
  if (hasDelta) {
    return `${reports.reduce((sum, report) => sum + report.diagnostics.deadlocks, 0)} delta`;
  }
  return `${Math.max(...reports.map((report) => report.diagnostics.deadlocks))} cumulative`;
}

function gateRow(stage: Stage, reports: Report[]): string {
  const attempts = reports.reduce((sum, report) => sum + report.operationsAttempted, 0);
  const posted = reports.reduce((sum, report) => sum + report.postedResponses, 0);
  const errors = reports.reduce(
    (sum, report) =>
      sum +
      report.thrownErrors +
      report.failedTransfers +
      report.idempotentResponses,
    0,
  );
  const invalid = reports.filter(
    (report) =>
      !report.invariants.ok ||
      !report.invariants.postedMatchesIterations ||
      !report.poolIsolation.isolated,
  ).length;
  const queue = reports.filter((report) => report.pooler?.enabled).length;
  const maxClWaiting = Math.max(
    0,
    ...reports.map((report) => report.pooler?.clWaiting ?? 0),
  );
  const maxWait = Math.max(
    0,
    ...reports.map((report) => report.pooler?.maxwaitSeconds ?? 0),
  );
  const gate =
    reports.length === stage.expectedCells &&
    attempts === posted &&
    errors === 0 &&
    invalid === 0 &&
    (stage.expectsPooler ? queue === reports.length && maxClWaiting === 0 && maxWait === 0 : true);
  return `| ${stage.name} | ${gate ? "PASS" : "FAIL"} | ${reports.length}/${stage.expectedCells} | ${attempts}/${posted} | ${errors} | ${invalid} | ${stage.expectsPooler ? `${queue}/${reports.length}, cl_waiting=${maxClWaiting}, maxwait=${maxWait}` : "n/a"} | ${deadlocksCell(reports)} |`;
}

function performanceRow(
  stageName: string,
  reports: Report[],
  mode: string,
  concurrency: number,
  variant?: string,
): string {
  const cells = reports.filter(
    (report) =>
      report.mode === mode &&
      report.concurrency === concurrency &&
      (variant === undefined || report.variant === variant),
  );
  if (cells.length === 0) return "";
  const p95 = cells.map((report) => report.latencyMs.p95);
  const p99 = cells.map((report) => report.latencyMs.p99);
  const ops = cells.map((report) => report.postedOpsPerSec);
  return `| ${stageName} | ${mode} | ${concurrency} | ${variant ?? cells[0].variant} | ${fmt(median(p95))} (${range(p95)}) | ${fmt(median(p99))} | ${fmt(median(ops))} |`;
}

const lines: string[] = [];
lines.push("# Final performance comparison");
lines.push("");
lines.push(
  "Generated from the direct A/B/C, PgBouncer, single-replica HTTP control and final Nginx + 3 API replica summaries. Warmup is excluded; every cell uses 500 measured iterations, 100 warmup iterations, 8000 run-scoped wallets and two rotated rounds.",
);
lines.push("");
lines.push("## Gates");
lines.push("");
lines.push(
  "| Stage | Gate | Cells | Attempts/posted | Errors+failed+idempotent | Invalid cells | PgBouncer queue | Deadlocks |",
);
lines.push("|---|---|---|---:|---:|---:|---|---|");
for (const stage of stages) {
  lines.push(gateRow(stage, await loadReports(stage)));
}
lines.push("");
lines.push(
  "The legacy summaries report PostgreSQL's cumulative `pg_stat_database.deadlocks` counter. The final HTTP summary reports a per-cell delta. The single historical deadlock was logged at 11:28:55 UTC between outbox-relay's `SELECT ... FOR UPDATE` and benchmark cleanup's `DELETE`; it did not affect a transfer response, and cleanup now retries deadlocks.",
);
lines.push(
  "The HTTP single-replica control predates the PgBouncer stats fix: traffic did pass through PgBouncer, but the summary has `pooler.enabled=false`, so it is not used for the queue gate.",
);
lines.push("");
lines.push("## Headline performance");
lines.push("");
lines.push(
  "| Stage | Mode | VUs | Variant | p95 median (round range) ms | p99 median ms | posted ops/s median |",
);
lines.push("|---|---|---:|---|---:|---:|---:|");
for (const stage of stages) {
  const reports = await loadReports(stage);
  const variants = [...new Set(reports.map((report) => report.variant))].sort();
  for (const mode of ["controlled", "max"]) {
    for (const concurrency of [50, 100, 200]) {
      for (const variant of variants) {
        const row = performanceRow(stage.name, reports, mode, concurrency, variant);
        if (row) lines.push(row);
      }
    }
  }
}
lines.push("");
lines.push("## Decision boundaries");
lines.push("");
lines.push(
  "- This is one PostgreSQL instance; no read replicas or sharding were introduced. Each stage changed one factor: ORM/runtime, then PgBouncer, then HTTP fan-out through three API replicas.",
);
lines.push(
  "- PgBouncer did not queue clients (`cl_waiting=0`, `maxwait=0`) and did not reliably improve tail latency. It remains useful as a connection boundary for multiple API replicas, not as a latency fix.",
);
lines.push(
  "- HTTP `acquireMs=0` and `transactionMs=0` by design; `sqlRoundTripMs` is end-to-end HTTP time for that variant, not clean DB execution time.",
);
lines.push(
  "- `systemWideSqlTimeMsPerPostedOp` uses `pg_stat_statements`, which is system-wide and includes relay/analytics activity; it is not per-operation DB cost.",
);
lines.push(
  "- The official `load:100k` profile has not been rerun after the final sequence. Any rerun must keep exactly 100000 attempts, zero failures/timeouts and all existing thresholds.",
);
lines.push("");
lines.push("## Recommendation");
lines.push("");
lines.push(
  "Keep the Bun.sql optimized write path in `packages/transfers/src/sql-runtime.ts`. It has the lowest or tied-lowest p95 at max c=100 in both direct and PgBouncer stages, the best PgBouncer throughput at max c=200, and the real HTTP stage passes every correctness and isolation gate. Drizzle remains only for schema, migrations and read models.",
);
lines.push(
  "Keep PgBouncer and the three API replicas as the lab topology because they protect the single Postgres backend from replica connection growth, but do not present them as the measured cause of the p95 improvement. The remaining tail is still bounded by the shared Postgres write path and client-side pool acquisition; the next architectural change would need a separate, controlled experiment.",
);
lines.push("");
lines.push(
  "No merge into `main`, no push of `dev-bun`, and no threshold/profile weakening were performed.",
);

await mkdir("artifacts", { recursive: true });
const out = "artifacts/FINAL_COMPARISON.md";
await Bun.write(out, lines.join("\n"));
console.log(`wrote ${out}`);
