import { monitorEventLoopDelay } from "node:perf_hooks";
import { env } from "@lab/config";

export type VariantId = "drizzle" | "bunsql" | "bunsql-optimized" | "http";
export type BenchMode = "controlled" | "max";

export type BenchOptions = {
  variants: VariantId[];
  concurrency: number[];
  modes: BenchMode[];
  rounds: number;
  iterations: number;
  warmup: number;
  rate: number;
  wallets: number;
  amountMinor: bigint;
  hotWallet: boolean;
  outDir: string;
  runId: string;
  sampleIntervalMs: number;
};

export type CallInput = {
  opIndex: number;
  sourceWalletId: string;
  destinationWalletId: string;
  idempotencyKey: string;
  transferId: string;
  correlationId: string;
};

export type VariantResult = {
  acquireMs: number;
  roundTripMs: number;
  transactionMs: number;
  state: "posted" | "failed" | "idempotent";
};

export type Variant = {
  id: VariantId;
  run: (input: CallInput) => Promise<VariantResult>;
  close: () => Promise<void>;
};

export type Observation = {
  totalMs: number;
  acquireMs: number;
  roundTripMs: number;
  transactionMs: number;
  state: VariantResult["state"] | "error";
  ok: boolean;
  error?: string;
};

export type DiagnosticSample = {
  at: string;
  active: number;
  idle: number;
  dbWaitEvents: number;
  lockWaits: number;
  blockedLocks: number;
  deadlocks: number;
  statementMs: number;
  cpuPerc: number;
  memUsage: string;
  blockIo: string;
  eventLoopMeanMs: number;
  eventLoopMaxMs: number;
};

export const BENCH_PREFIX = "benchwallet_";
export const OPENING_BALANCE_MINOR = 1_000_000_000_000n;
export const CURRENCY = "USD" as const;
export const TOPIC_TRANSFERS = "lab.transfers.v1";

export function parseArgs(argv: string[]): BenchOptions {
  const read = (name: string, fallback: string): string => {
    const found = argv.find((arg) => arg.startsWith(`--${name}=`));
    return found ? found.slice(name.length + 3) : fallback;
  };
  const has = (name: string): boolean => argv.includes(`--${name}`);

  const variants = read("variants", "drizzle,bunsql,bunsql-optimized")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean) as VariantId[];
  const concurrency = read("concurrency", "1,10,50,100,200")
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
  const modes = read("modes", "controlled,max")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean) as BenchMode[];
  const runId = read("run-id", crypto.randomUUID().slice(0, 8));
  if (!/^[a-zA-Z0-9_-]+$/.test(runId)) {
    throw new Error("--run-id must contain only letters, digits, '_' or '-'");
  }
  const amountMinor = BigInt(read("amount", "100"));
  if (amountMinor <= 0n) throw new Error("--amount must be positive");

  return {
    variants,
    concurrency,
    modes,
    rounds: Number(read("rounds", "2")),
    iterations: Number(read("iterations", "500")),
    warmup: Number(read("warmup", "100")),
    rate: Number(read("rate", "20")),
    wallets: Number(read("wallets", "8000")),
    amountMinor,
    hotWallet: has("hot-wallet"),
    outDir: read("out", "artifacts/benchmarks"),
    runId,
    sampleIntervalMs: Number(read("sample-interval", "1000")),
  };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function maximum(values: number[]): number {
  return values.reduce((result, value) => Math.max(result, value), 0);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function numberText(value: bigint): string {
  return value.toString();
}

export function idempotencyPattern(runId: string): string {
  return `bench:${runId}:%`;
}

export function walletPattern(runId: string): string {
  return `benchwallet_${runId}_%`;
}

export async function ensureDataset(
  sql: any,
  wallets: number,
  runId: string,
): Promise<string[]> {
  await sql.unsafe(
    `
      insert into accounts.accounts (id, customer_id, currency, status)
      values ($1, $2, 'USD', 'active')
      on conflict (id) do nothing
    `,
    [`bench_acc_${runId}`, `bench_customer_${runId}`],
  );
  await sql.unsafe(
    `
      insert into accounts.wallets (id, account_id, currency, balance_minor, version)
      select 'benchwallet_' || $1 || '_' || lpad(i::text, 5, '0'), $2, 'USD', $3::bigint, 1
      from generate_series(0, $4::int - 1) i
      on conflict (id) do nothing
    `,
    [runId, `bench_acc_${runId}`, numberText(OPENING_BALANCE_MINOR), wallets],
  );
  const rows = await sql.unsafe(
    `select id from accounts.wallets where id like $1 order by id limit $2::int`,
    [walletPattern(runId), wallets],
  );
  return rows.map((row: { id: string }) => row.id);
}

async function retryOnDeadlock(operation: () => Promise<unknown>): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await operation();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("deadlock detected") || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

export async function resetDataset(sql: any, runId: string): Promise<void> {
  await retryOnDeadlock(() =>
    sql.unsafe(
      `
        delete from transfers.outbox
        where aggregate_id in (
          select id from transfers.transfers where idempotency_key like $1
        )
      `,
      [idempotencyPattern(runId)],
    ),
  );
  await retryOnDeadlock(() =>
    sql.unsafe(
      `
        delete from ledger.entries
        where transfer_id in (
          select id from transfers.transfers where idempotency_key like $1
        )
      `,
      [idempotencyPattern(runId)],
    ),
  );
  await retryOnDeadlock(() =>
    sql.unsafe(
      `
        delete from ledger.postings
        where transfer_id in (
          select id from transfers.transfers where idempotency_key like $1
        )
      `,
      [idempotencyPattern(runId)],
    ),
  );
  await retryOnDeadlock(() =>
    sql.unsafe(`delete from transfers.transfers where idempotency_key like $1`, [
      idempotencyPattern(runId),
    ]),
  );
  await retryOnDeadlock(() =>
    sql.unsafe(
      `update accounts.wallets set balance_minor = $1::bigint, version = 1, updated_at = now() where id like $2`,
      [numberText(OPENING_BALANCE_MINOR), walletPattern(runId)],
    ),
  );
}

export async function validateInvariants(
  sql: any,
  amountMinor: bigint,
  wallets: number,
  runId: string,
): Promise<Record<string, unknown>> {
  const pattern = idempotencyPattern(runId);
  const [counts] = await sql.unsafe(
    `
      select
        count(*) filter (where state = 'posted')::int as posted,
        count(*) filter (where state = 'failed')::int as failed,
        count(distinct idempotency_key)::int as unique_keys
      from transfers.transfers where idempotency_key like $1
    `,
    [pattern],
  );
  const [ledger] = await sql.unsafe(
    `
      select
        coalesce(sum(amount_minor) filter (where side = 'debit'), 0)::text as debit_total,
        coalesce(sum(amount_minor) filter (where side = 'credit'), 0)::text as credit_total,
        count(*)::int as entries
      from ledger.entries
      where transfer_id in (
        select id from transfers.transfers where idempotency_key like $1
      )
    `,
    [pattern],
  );
  const [postings] = await sql.unsafe(
    `
      select count(*)::int as postings
      from ledger.postings
      where transfer_id in (
        select id from transfers.transfers where idempotency_key like $1
      )
    `,
    [pattern],
  );
  const [balances] = await sql.unsafe(
    `
      select
        coalesce(sum(balance_minor), 0)::text as total,
        count(*)::int as wallet_count,
        count(*) filter (where balance_minor < 0)::int as negative_wallets
      from accounts.wallets where id like $1
    `,
    [walletPattern(runId)],
  );
  const [outbox] = await sql.unsafe(
    `
      select count(*)::int as events from transfers.outbox
      where event_type = 'transfer.posted.v1'
        and aggregate_id in (
          select id from transfers.transfers where idempotency_key like $1
        )
    `,
    [pattern],
  );
  const expectedTotal = OPENING_BALANCE_MINOR * BigInt(balances.wallet_count ?? wallets);
  const expectedMovement = BigInt(counts.posted ?? 0) * amountMinor;
  return {
    posted: counts.posted ?? 0,
    failed: counts.failed ?? 0,
    uniqueIdempotencyKeys: counts.unique_keys ?? 0,
    debitTotal: ledger.debit_total ?? "0",
    creditTotal: ledger.credit_total ?? "0",
    ledgerEntries: ledger.entries ?? 0,
    ledgerPostings: postings.postings ?? 0,
    expectedMovement: numberText(expectedMovement),
    walletTotal: balances.total ?? "0",
    expectedWalletTotal: numberText(expectedTotal),
    negativeWallets: balances.negative_wallets ?? 0,
    postedEvents: outbox.events ?? 0,
    ok:
      Number(counts.failed ?? 0) === 0 &&
      Number(counts.unique_keys ?? 0) === Number(counts.posted ?? 0) &&
      Number(ledger.entries ?? 0) === Number(counts.posted ?? 0) * 2 &&
      Number(postings.postings ?? 0) === Number(counts.posted ?? 0) &&
      BigInt(ledger.debit_total ?? "0") === expectedMovement &&
      BigInt(ledger.credit_total ?? "0") === expectedMovement &&
      BigInt(balances.total ?? "0") === expectedTotal &&
      Number(balances.negative_wallets ?? 0) === 0 &&
      Number(outbox.events ?? 0) === Number(counts.posted ?? 0),
  };
}

async function psql(command: string): Promise<string> {
  const process = Bun.spawn(
    ["docker", "exec", "lab-postgres", "psql", "-U", "lab", "-d", "lab_dev", "-At", "-c", command],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  if (code !== 0) throw new Error(`psql failed: ${stderr.trim()}`);
  return stdout.trim();
}

export async function resetPgStatements(): Promise<void> {
  await psql("select pg_stat_statements_reset()");
}

export async function pgStatementsTotalMs(): Promise<number> {
  const value = await psql(
    "select coalesce(sum(total_exec_time),0)::text from pg_stat_statements",
  );
  return Number(value);
}

export class DiagnosticsSampler {
  private readonly samples: DiagnosticSample[] = [];
  private timer: Timer | undefined;
  private busy = false;
  private readonly loop = monitorEventLoopDelay({ resolution: 10 });

  constructor(private readonly intervalMs = 1000) {}

  async start(): Promise<void> {
    this.loop.enable();
    this.loop.reset();
    await this.take();
    this.timer = setInterval(() => {
      void this.take();
    }, this.intervalMs);
  }

  async stop(): Promise<DiagnosticSample[]> {
    if (this.timer) clearInterval(this.timer);
    await this.take();
    this.loop.disable();
    return this.samples;
  }

  private async take(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const activity = await psql(`
        select
          count(*) filter (where state = 'active')::int,
          count(*) filter (where state = 'idle')::int,
          count(*) filter (where state = 'active' and wait_event_type is not null)::int
        from pg_stat_activity where datname = 'lab_dev'
      `);
      const [active = "0", idle = "0", dbWaitEvents = "0"] = activity.split("|");
      const lockWaits = Number(
        await psql(
          `select count(*)::int from pg_stat_activity where datname='lab_dev' and wait_event_type='Lock'`,
        ),
      );
      const blockedLocks = Number(
        await psql(
          `select count(*)::int from pg_locks where not granted and database=(select oid from pg_database where datname='lab_dev')`,
        ),
      );
      const deadlocks = Number(
        await psql(`select deadlocks::int from pg_stat_database where datname='lab_dev'`),
      );
      const statementMs = Number(
        await psql(`select coalesce(sum(total_exec_time),0)::text from pg_stat_statements`),
      );
      const stats = await Bun.spawn(
        ["docker", "stats", "--no-stream", "--format", "{{json .}}", "lab-postgres"],
        { stdout: "pipe", stderr: "pipe" },
      );
      const statsText = (await new Response(stats.stdout).text()).trim().split("\n")[0] ?? "{}";
      const parsed = JSON.parse(statsText) as Record<string, string>;
      const eventLoop = {
        meanMs: this.loop.mean / 1_000_000,
        maxMs: this.loop.max / 1_000_000,
      };
      this.loop.reset();
      this.samples.push({
        at: new Date().toISOString(),
        active: Number(active),
        idle: Number(idle),
        dbWaitEvents: Number(dbWaitEvents),
        lockWaits,
        blockedLocks,
        deadlocks,
        statementMs,
        cpuPerc: Number.parseFloat(parsed.CPUPerc ?? "0") || 0,
        memUsage: parsed.MemUsage ?? "",
        blockIo: parsed.BlockIO ?? "",
        eventLoopMeanMs: eventLoop.meanMs,
        eventLoopMaxMs: eventLoop.maxMs,
      });
    } catch (error) {
      this.samples.push({
        at: new Date().toISOString(),
        active: -1,
        idle: -1,
        dbWaitEvents: -1,
        lockWaits: -1,
        blockedLocks: -1,
        deadlocks: -1,
        statementMs: -1,
        cpuPerc: -1,
        memUsage: (error as Error).message,
        blockIo: "",
        eventLoopMeanMs: this.loop.mean / 1_000_000,
        eventLoopMaxMs: this.loop.max / 1_000_000,
      });
    } finally {
      this.busy = false;
    }
  }
}

export function summarizeDiagnostics(samples: DiagnosticSample[]): Record<string, unknown> {
  const valid = samples.filter((sample) => sample.active >= 0);
  const cpu = valid.map((sample) => sample.cpuPerc);
  return {
    sampleCount: valid.length,
    maxActiveConnections: maximum(valid.map((sample) => sample.active)),
    maxIdleConnections: maximum(valid.map((sample) => sample.idle)),
    maxDbWaitEvents: maximum(valid.map((sample) => sample.dbWaitEvents)),
    maxLockWaits: maximum(valid.map((sample) => sample.lockWaits)),
    maxBlockedLocks: maximum(valid.map((sample) => sample.blockedLocks)),
    deadlocks: maximum(valid.map((sample) => sample.deadlocks)),
    dbCpuPercMean: mean(cpu),
    dbCpuPercMax: maximum(cpu),
    benchmarkProcessEventLoopMeanMs: mean(valid.map((sample) => sample.eventLoopMeanMs)),
    benchmarkProcessEventLoopMaxMs: maximum(valid.map((sample) => sample.eventLoopMaxMs)),
    memUsage: valid.at(-1)?.memUsage ?? "",
    blockIo: valid.at(-1)?.blockIo ?? "",
  };
}

export function databaseUrl(): string {
  return env.LAB_DATABASE_URL;
}

export function adminDatabaseUrl(): string {
  return process.env.LAB_BENCH_ADMIN_DATABASE_URL ?? databaseUrl();
}

export function poolMax(): number {
  return env.LAB_DB_POOL_MAX;
}

export function formatTable(rows: Array<Record<string, string | number>>): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0] ?? {});
  const widths = new Map<string, number>();
  for (const header of headers) {
    widths.set(header, Math.max(header.length, ...rows.map((row) => String(row[header] ?? "").length)));
  }
  const render = (row: Record<string, string | number>): string =>
    headers.map((header) => String(row[header] ?? "").padEnd(widths.get(header) ?? 0)).join("  ");
  return [render(Object.fromEntries(headers.map((header) => [header, header]))), ...rows.map(render)].join("\n");
}
