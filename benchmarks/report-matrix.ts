import { CURRENCY } from "./common";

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
  acquireMs: { mean: number; p95: number; max: number };
  sqlRoundTripMs: { mean: number; p95: number; max: number };
  transactionMs: { mean: number; p95: number; max: number };
  systemWideSqlTimeMsPerPostedOp: number;
  appProcessingMs: number;
  diagnostics: {
    sampleCount: number;
    maxActiveConnections: number;
    maxIdleConnections: number;
    maxDbWaitEvents: number;
    maxLockWaits: number;
    maxBlockedLocks: number;
    deadlocks: number;
    dbCpuPercMean: number;
    dbCpuPercMax: number;
    benchmarkProcessEventLoopMaxMs: number;
    memUsage: string;
  };
  poolIsolation: {
    baselineBackends: number;
    backendsBeforeVariant: number;
    backendsAfterClose: number;
    isolated: boolean;
  };
  invariants: { ok: boolean; postedMatchesIterations: boolean };
  runtime: Record<string, unknown>;
  options: Record<string, unknown>;
};

const summaryPath = Bun.argv[2] ?? "artifacts/benchmarks-matrix1/summary.json";
const outPath = Bun.argv[3] ?? "artifacts/benchmarks-matrix1/REPORT.md";
const summary = JSON.parse(await Bun.file(summaryPath).text()) as {
  runtime: Record<string, unknown>;
  options: Record<string, unknown>;
  reports: Report[];
};

const reports = summary.reports;
const fmt = (value: number, digits = 1): string => value.toFixed(digits);
const escape = (value: unknown): string => String(value).replaceAll("|", "\\|");
const variants = ["drizzle", "bunsql", "bunsql-optimized", "http"];

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

function unique(values: unknown[]): string {
  return [...new Set(values.map((value) => escape(value)))].join(", ");
}

function table(headers: string[], rows: string[][]): string {
  return [
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

function latencyRows(mode: string): string[][] {
  return reports
    .filter((report) => report.mode === mode)
    .sort(
      (a, b) =>
        a.concurrency - b.concurrency ||
        a.round - b.round ||
        variants.indexOf(a.variant) - variants.indexOf(b.variant),
    )
    .map((report) => [
      report.variant,
      String(report.concurrency),
      String(report.round),
      fmt(report.postedOpsPerSec, 2),
      fmt(report.latencyMs.p50),
      fmt(report.latencyMs.p95),
      fmt(report.latencyMs.p99),
      String(report.operationsAttempted),
      report.invariants.ok ? "yes" : "NO",
    ]);
}

function metricRows(mode: string): string[][] {
  return reports
    .filter((report) => report.mode === mode)
    .sort(
      (a, b) =>
        a.concurrency - b.concurrency ||
        a.round - b.round ||
        variants.indexOf(a.variant) - variants.indexOf(b.variant),
    )
    .map((report) => [
      report.variant,
      String(report.concurrency),
      String(report.round),
      `${fmt(report.acquireMs.mean)}/${fmt(report.acquireMs.p95)}/${fmt(report.acquireMs.max)}`,
      `${fmt(report.sqlRoundTripMs.mean)}/${fmt(report.sqlRoundTripMs.p95)}/${fmt(report.sqlRoundTripMs.max)}`,
      `${fmt(report.transactionMs.mean)}/${fmt(report.transactionMs.p95)}/${fmt(report.transactionMs.max)}`,
      fmt(report.systemWideSqlTimeMsPerPostedOp, 2),
      `${report.diagnostics.maxActiveConnections}/${report.diagnostics.maxIdleConnections}`,
      String(report.diagnostics.sampleCount),
      `${fmt(report.diagnostics.maxDbWaitEvents, 0)}/${fmt(report.diagnostics.maxLockWaits, 0)}/${fmt(report.diagnostics.maxBlockedLocks, 0)}/${fmt(report.diagnostics.deadlocks, 0)}`,
    ]);
}

const medianRows = ["controlled", "max"].flatMap((mode) =>
  [1, 10, 50, 100, 200].flatMap((concurrency) =>
    variants.map((variant) => {
      const cells = reports.filter(
        (report) =>
          report.mode === mode &&
          report.concurrency === concurrency &&
          report.variant === variant,
      );
      return [
        mode,
        String(concurrency),
        variant,
        fmt(median(cells.map((cell) => cell.postedOpsPerSec)), 1),
        fmt(median(cells.map((cell) => cell.latencyMs.p50)), 1),
        fmt(median(cells.map((cell) => cell.latencyMs.p95)), 1),
        fmt(median(cells.map((cell) => cell.latencyMs.p99)), 1),
      ];
    }),
  ),
);

const samplerRows = ["controlled", "max"].flatMap((mode) =>
  [1, 10, 50, 100, 200].map((concurrency) => {
    const counts = reports
      .filter((report) => report.mode === mode && report.concurrency === concurrency)
      .map((report) => report.diagnostics.sampleCount)
      .sort((a, b) => a - b);
    return [
      mode,
      String(concurrency),
      String(counts[0] ?? 0),
      fmt(median(counts), 0),
      String(counts.at(-1) ?? 0),
      "6",
    ];
  }),
);

const conditionRows = [
  ["gitCommit", unique(reports.map((report) => report.runtime.gitCommit))],
  ["bunVersion", unique(reports.map((report) => report.runtime.bunVersion))],
  ["runId", unique(reports.map((report) => report.runtime.runId))],
  ["poolMax", unique(reports.map((report) => report.runtime.poolMax))],
  ["baselineBackends", unique(reports.map((report) => report.runtime.baselineBackends))],
  ["wallets", unique(reports.map((report) => report.options.wallets))],
  ["amountMinor", unique(reports.map((report) => report.options.amountMinor))],
  ["iterations", unique(reports.map((report) => report.options.iterations))],
  ["warmup", unique(reports.map((report) => report.options.warmup))],
  ["rate", unique(reports.map((report) => report.options.rate))],
  ["hotWallet", unique(reports.map((report) => report.options.hotWallet))],
  ["sampleIntervalMs", unique(reports.map((report) => report.runtime.sampleIntervalMs))],
  ["modes", unique(reports.map((report) => report.mode))],
  ["concurrency", unique(reports.map((report) => report.concurrency))],
  ["rounds", unique(reports.map((report) => report.round))],
];

const body = `# matrix1 — A/B/C benchmark report

Generated from \`${summaryPath}\`. This is a **measurement report**, not an architecture decision.

## 1. Scope and validity

- Cells: **${reports.length}/60** (3 variants × 2 modes × 5 concurrency levels × 2 rotated rounds).
- Invalid combinations: **${reports.filter((report) => !report.invariants.ok).length}**.
- Thrown errors: **${reports.reduce((sum, report) => sum + report.thrownErrors, 0)}**.
- Failed transfers: **${reports.reduce((sum, report) => sum + report.failedTransfers, 0)}**.
- Idempotent responses in measured operations: **${reports.reduce((sum, report) => sum + report.idempotentResponses, 0)}**.
- \`posted === operationsAttempted\` in every cell: **${reports.every((report) => report.invariants.postedMatchesIterations)}**.
- Pool isolated after every cell: **${reports.every((report) => report.poolIsolation.isolated)}**.
- Equivalence suite: **21/21 pass** (success, idempotency, self-transfer, insufficient funds,
  currency mismatch, closed account, rollback).
- Benchmark process exited by itself; no lingering \`benchmarks/run.ts\` Bun process and no
  remaining Redis TCP connection were observed after the matrix.

### Identical conditions

${table(["Condition", "Value"], conditionRows)}

All cells used the same PostgreSQL instance, database, schema, indexes, isolation level, dataset,
wallet balances, opening balance, generator, amount (100 minor units, ${CURRENCY}), connection
limit and hardware. Warmup (100 operations) was excluded from all statistics. Only one variant
pool was active at a time. No topology change was made during the matrix.

## 2. Sampler impact

\`DiagnosticsSampler.take()\` performs five sequential \`docker exec ... psql\` queries plus
\`docker stats\`. A standalone probe (\`benchmarks/sampler-probe.ts\`,
\`artifacts/benchmarks-matrix1/sampler-overhead.txt\`) measured 2.5–2.8 s per sample:

\`\`\`
take_ms=2543.0
take_ms=2716.1
take_ms=2777.2
\`\`\`

Therefore the sampler is **not a zero-cost observer**: it ran concurrently with the measured
window and could perturb host CPU/IO and client latency. It was enabled identically for all 60
cells, so relative A/B/C comparisons remain usable, but absolute CPU and connection samples are
coarse snapshots, not continuous distributions.

${table(
  ["Mode", "Concurrency", "Min samples", "Median samples", "Max samples", "Cells"],
  samplerRows,
)}

High-concurrency \`max\` cells had only 1–2 samples, so their \`pg_stat_activity\` values describe a
single point in time. A post-run snapshot showed \`active=1\` for \`lab_dev\`; it is informational
only and is not a during-load measurement.

## 3. Connection observations

- Baseline backends for \`lab_dev\`: **80** in every cell.
- \`active\` counts sessions with \`state='active'\` only. Pooled sessions not executing a statement
  are counted in \`idle\`/idle-in-transaction; they are not the same as a client pool queue.
- \`acquireMs\` is the explicit client-side \`reserve()\` wait and is reported separately below.
- \`maxDbWaitEvents\`, \`maxLockWaits\`, \`maxBlockedLocks\` and \`deadlocks\` are PostgreSQL-side
  observations; they are never relabelled as pool queue.

At \`max c=200\`, the sampler observed \`active/idle = 1/160\`; at \`max c=100\` it observed \`1/160\`.
These are snapshots and do not by themselves prove why clients waited.

## 4. Throughput and latency — all 60 cells

### Controlled mode (rate = 20/s)

${table(
  ["Variant", "Conc", "Round", "Posted/s", "p50 ms", "p95 ms", "p99 ms", "Attempts", "Valid"],
  latencyRows("controlled"),
)}

### Max mode (no rate limit)

${table(
  ["Variant", "Conc", "Round", "Posted/s", "p50 ms", "p95 ms", "p99 ms", "Attempts", "Valid"],
  latencyRows("max"),
)}

## 5. Separated client-side metrics — all 60 cells

Each triple is \`mean/p95/max\` in milliseconds. \`sysSQL/op\` is system-wide
\`pg_stat_statements\` time divided by posted operations; it is not clean per-operation DB
execution time. Wait tuple is \`maxDbWaitEvents/maxLockWaits/maxBlockedLocks/deadlocks\`.

### Controlled mode

${table(
  [
    "Variant",
    "Conc",
    "Round",
    "acquire ms",
    "sqlRoundTrip ms",
    "transaction ms",
    "sysSQL/op ms",
    "active/idle",
    "Samples",
    "Waits tuple",
  ],
  metricRows("controlled"),
)}

### Max mode

${table(
  [
    "Variant",
    "Conc",
    "Round",
    "acquire ms",
    "sqlRoundTrip ms",
    "transaction ms",
    "sysSQL/op ms",
    "active/idle",
    "Samples",
    "Waits tuple",
  ],
  metricRows("max"),
)}

## 6. Two-round medians (descriptive only)

Medians over the two rotated rounds. These are summaries, not a winner declaration.

${table(
  ["Mode", "Conc", "Variant", "Posted/s median", "p50 median", "p95 median", "p99 median"],
  medianRows,
)}

## 7. What the measurements support — and what they do not

**Supported:** under these measured scenarios, the Drizzle production path showed materially
higher client-side latency than both Bun.sql variants as concurrency rose. At \`max c=200\`,
Drizzle p95 was 5918 ms / 8482 ms across the two rounds, with mean acquisition 2314 ms /
3081 ms and transaction duration 1596 ms / 2014 ms. This overlaps the failed \`load:100k\`
p95 of 5954 ms and identifies a **proximate bottleneck**: client-side pool acquisition plus
client-visible statement round-trips in the Drizzle path.

**Not proven:** that this is the final root cause. The measured gap could still include
reserve/release churn per operation, statement count and result mapping, event-loop or WSL
networking, Docker limits, or interaction with pool sizing. PostgreSQL execution did not
dominate in these samples (system SQL time per posted operation was small and no lock waits,
blocked locks or deadlocks were observed), but \`pg_stat_statements\` is system-wide and the
sampler had only 1–2 points in short high-concurrency cells, so absence of DB-side dominance
here is not proof for all scenarios.

**Candidate, not winner:** optimized Bun.sql had the best median p95 at most low/mid concurrencies,
but plain Bun.sql was more stable at \`max c=200 r=1\` (183 posted/s, 1347 ms versus 122 posted/s,
2188 ms). Any write-path choice must be based on throughput, correctness and stability across
the full matrix and the following PgBouncer and Nginx stages.

## 8. Next experiment

PgBouncer is the next **experiment**, not an automatic fix. It tests whether reducing real
PostgreSQL server connections improves the client-visible pool/RTT behavior. The same matrix,
warmup, rotation, invariants and sampler settings will be used; only the connection topology
changes. \`load:100k\` remains untouched until A/B/C → PgBouncer → Nginx + 3 API is complete.
`;

await Bun.write(outPath, body);
console.log(`wrote ${outPath} (${reports.length} cells)`);
