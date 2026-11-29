import { mkdir } from "node:fs/promises";
import path from "node:path";
import { assertLocalUrl, dockerTarget, env } from "@lab/config";

type Scenario = "smoke" | "baseline" | "stress" | "spike" | "soak" | "100k";

type Profile = {
  vus: number;
  maxVus: number;
  rate: number;
  wallets: number;
  duration: string;
  amountMinor: string;
  expectedIterations: number | null;
};

type ThresholdResult = { ok?: boolean };

type LoadSummary = {
  scenario: string;
  runId: string;
  iterations: number;
  transferAttempts: number;
  successfulRequests: number;
  failedRequests: number;
  requestsPerSecond: number;
  latency?: { p50?: number; p90?: number; p95?: number; p99?: number };
  timeouts: number;
  errors: Record<string, number>;
  thresholds?: Record<string, ThresholdResult>;
  serviceMetrics?: Record<string, unknown>;
  [key: string]: unknown;
};

const profiles: Record<Scenario, Profile> = {
  smoke: {
    vus: 10,
    maxVus: 50,
    rate: 0,
    wallets: 200,
    duration: "2m",
    amountMinor: "100",
    expectedIterations: 100,
  },
  baseline: {
    vus: 50,
    maxVus: 200,
    rate: 20,
    wallets: 200,
    duration: "10m",
    amountMinor: "100",
    expectedIterations: 10000,
  },
  stress: {
    vus: 10,
    maxVus: 200,
    rate: 0,
    wallets: 300,
    duration: "2m",
    amountMinor: "100",
    expectedIterations: null,
  },
  spike: {
    vus: 10,
    maxVus: 300,
    rate: 0,
    wallets: 300,
    duration: "2m",
    amountMinor: "100",
    expectedIterations: null,
  },
  soak: {
    vus: 50,
    maxVus: 50,
    rate: 10,
    wallets: 200,
    duration: "2m",
    amountMinor: "100",
    expectedIterations: null,
  },
  "100k": {
    vus: 200,
    maxVus: 200,
    rate: 0,
    // One disjoint wallet pair per VU, with headroom because k6 shared
    // iterations distribute work across all 200 VUs.
    wallets: 8000,
    duration: "60m",
    amountMinor: "100",
    expectedIterations: 100000,
  },
};

function readScenario(): Scenario {
  const flag = process.argv.find((arg) => arg.startsWith("--scenario="));
  const index = process.argv.indexOf("--scenario");
  const next = index >= 0 ? process.argv[index + 1] : undefined;
  const value = flag?.split("=")[1] ?? next ?? process.env.SCENARIO ?? "smoke";
  if (!(value in profiles)) {
    throw new Error(`unknown scenario ${value}; choose from ${Object.keys(profiles).join(", ")}`);
  }
  return value as Scenario;
}

async function assertDocker(): Promise<void> {
  const process = Bun.spawn(["docker", "compose", "version"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  const code = await process.exited;
  if (code !== 0) {
    throw new Error("Docker Compose v2 is required. Start Docker Desktop and retry.");
  }
}

async function assertApi(url: string): Promise<void> {
  assertLocalUrl(url, "LAB_API_URL");
  try {
    const response = await fetch(`${url.replace(/\/$/, "")}/health`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
  } catch (error) {
    throw new Error(`API is not reachable at ${url}: ${(error as Error).message}`);
  }
}

async function promQuery(expression: string): Promise<unknown[]> {
  try {
    const url = new URL("http://127.0.0.1:9090/api/v1/query");
    url.searchParams.set("query", expression);
    const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return [];
    const body = (await response.json()) as {
      data?: { result?: Array<{ value?: [number, string]; metric?: Record<string, string> }> };
    };
    return (body.data?.result ?? []).map((item) => ({
      metric: item.metric ?? {},
      value: item.value?.[1] ?? null,
    }));
  } catch {
    return [];
  }
}

async function collectServiceMetrics(): Promise<Record<string, unknown>> {
  const [requestRate, p95, consumerLag, memory] = await Promise.all([
    promQuery("sum(rate(lab_http_requests_total[1m]))"),
    promQuery(
      "histogram_quantile(0.95, sum by (le, job) (rate(lab_http_request_duration_seconds_bucket[1m])))",
    ),
    promQuery("max(lab_kafka_consumer_lag)"),
    promQuery("sum by (job) (process_resident_memory_bytes)"),
  ]);
  return {
    available: requestRate.length > 0 || memory.length > 0,
    requestRate,
    p95,
    consumerLag,
    memoryBytesByJob: memory,
  };
}

function validateSummary(
  scenario: Scenario,
  profile: Profile,
  summary: LoadSummary,
  k6ExitCode: number,
): string[] {
  const failures: string[] = [];
  if (k6ExitCode !== 0) failures.push(`k6 exited with code ${k6ExitCode}`);
  if (profile.expectedIterations !== null && summary.iterations !== profile.expectedIterations) {
    failures.push(
      `expected ${profile.expectedIterations} iterations, got ${summary.iterations ?? 0}`,
    );
  }
  if (scenario === "100k" && summary.transferAttempts !== 100000) {
    failures.push(`expected 100000 transfer attempts, got ${summary.transferAttempts ?? 0}`);
  }
  if ((summary.failedRequests ?? 0) > 0) {
    failures.push(`${summary.failedRequests} failed requests`);
  }
  if ((summary.timeouts ?? 0) > 0) failures.push(`${summary.timeouts} timeouts`);
  for (const [name, threshold] of Object.entries(summary.thresholds ?? {})) {
    if (threshold?.ok === false) failures.push(`threshold ${name} failed`);
  }
  return failures;
}

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const root = path.resolve(here, "../../..");
const scenario = readScenario();
const profile = profiles[scenario];
const runId = process.env.RUN_ID ?? new Date().toISOString().replace(/[:.]/g, "-");
const summaryRelative = `artifacts/load/${scenario}-${runId}.json`;
const summaryAbsolute = path.join(root, summaryRelative);

await mkdir(path.dirname(summaryAbsolute), { recursive: true });
await assertDocker();

const hostApiUrl = env.LAB_API_URL.replace(/\/$/, "");
await assertApi(hostApiUrl);
const containerApiUrl = dockerTarget(hostApiUrl);

const k6Env: Record<string, string> = {
  SCENARIO: scenario,
  RUN_ID: runId,
  API_URL: containerApiUrl,
  SEED: String(env.LAB_LOAD_SEED),
  WALLETS: String(profile.wallets),
  OPENING_BALANCE_MINOR: "1000000000000",
  AMOUNT_MINOR: profile.amountMinor,
  VUS: String(profile.vus),
  MAX_VUS: String(profile.maxVus),
  DURATION: profile.duration,
  RATE: String(profile.rate),
  MAX_ERROR_RATE: "0.01",
  SUMMARY_FILE: summaryRelative,
};

const args = ["compose", "run", "--rm"];
for (const [key, value] of Object.entries(k6Env)) args.push("-e", `${key}=${value}`);
args.push("k6", "run", "/work/load/k6/transfers.js");

console.log(`Starting ${scenario} load against validated local target ${containerApiUrl}`);
const k6 = Bun.spawn(["docker", ...args], {
  cwd: root,
  stdout: "inherit",
  stderr: "inherit",
  env: { ...process.env, ...k6Env },
});
const exitCode = await k6.exited;

let summary: LoadSummary | null = null;
try {
  summary = (await Bun.file(summaryAbsolute).json()) as LoadSummary;
} catch {
  console.error(`k6 finished but ${summaryRelative} could not be read`);
}

if (!summary) {
  process.exitCode = 1;
} else {
  summary.serviceMetrics = await collectServiceMetrics();
  await Bun.write(summaryAbsolute, `${JSON.stringify(summary, null, 2)}\n`);

  console.log("\nLoad summary");
  console.log(`  scenario:      ${summary.scenario}`);
  console.log(`  iterations:    ${summary.iterations}`);
  console.log(`  successful:    ${summary.successfulRequests}`);
  console.log(`  failed:        ${summary.failedRequests}`);
  console.log(`  RPS:           ${Number(summary.requestsPerSecond).toFixed(2)}`);
  console.log(
    `  latency ms:    p50=${summary.latency?.p50} p90=${summary.latency?.p90} p95=${summary.latency?.p95} p99=${summary.latency?.p99}`,
  );
  console.log(`  timeouts:      ${summary.timeouts}`);
  console.log(`  errors:        ${JSON.stringify(summary.errors)}`);
  console.log(`  report:        ${summaryRelative}`);

  const failures = validateSummary(scenario, profile, summary, exitCode ?? 1);
  if (failures.length > 0) {
    for (const failure of failures) console.error(`  FAIL: ${failure}`);
    process.exitCode = 1;
  } else {
    console.log("  thresholds:    all passed");
    process.exitCode = 0;
  }
}
