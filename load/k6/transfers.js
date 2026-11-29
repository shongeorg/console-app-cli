import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const scenario = __ENV.SCENARIO || 'smoke';
const runId = __ENV.RUN_ID || String(Date.now());
const seed = Number(__ENV.SEED || '20261129');
const wallets = Number(__ENV.WALLETS || '200');
const openingBalanceMinor = __ENV.OPENING_BALANCE_MINOR || '1000000000000';
const amountMinor = __ENV.AMOUNT_MINOR || '100';
const requestsPerVuPerSecond = Number(__ENV.RATE || '0');
const vus = Number(__ENV.VUS || '50');
const maxVus = Number(__ENV.MAX_VUS || '200');
const duration = __ENV.DURATION || '2m';
const maxErrorRate = Number(__ENV.MAX_ERROR_RATE || '0.01');
const baseUrl = (__ENV.API_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');

const errors4xx = new Counter('errors_4xx');
const errors5xx = new Counter('errors_5xx');
const networkErrors = new Counter('network_errors');
const timeouts = new Counter('timeouts');
const transferAttempts = new Counter('transfer_attempts');
const transferAccepted = new Counter('transfer_accepted');

const profiles = {
  smoke: { executor: 'shared-iterations', vus: 10, iterations: 100, maxDuration: '2m' },
  baseline: { executor: 'shared-iterations', vus, iterations: 10000, maxDuration: '10m' },
  stress: {
    executor: 'ramping-vus',
    startVUs: 10,
    stages: [
      { duration: '30s', target: Math.min(50, maxVus) },
      { duration: '30s', target: Math.min(150, maxVus) },
      { duration: '30s', target: maxVus },
      { duration: '30s', target: 10 },
    ],
    gracefulRampDown: '10s',
  },
  spike: {
    executor: 'ramping-vus',
    startVUs: 10,
    stages: [
      { duration: '20s', target: 10 },
      { duration: '5s', target: maxVus },
      { duration: '40s', target: maxVus },
      { duration: '20s', target: 10 },
    ],
    gracefulRampDown: '10s',
  },
  soak: { executor: 'constant-vus', vus, duration, gracefulStop: '10s' },
  '100k': {
    executor: 'shared-iterations',
    vus,
    iterations: 100000,
    maxDuration: '60m',
  },
};

const profile = profiles[scenario] || profiles.smoke;

export const options = {
  scenarios: { transfers: profile },
  thresholds: {
    http_req_failed: [`rate<${maxErrorRate}`],
    http_req_duration: ['p(95)<2000'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  discardResponseBodies: false,
};

export function setup() {
  const response = http.post(
    `${baseUrl}/load/setup`,
    JSON.stringify({ wallets, seed, openingBalanceMinor }),
    {
      headers: { 'content-type': 'application/json', 'x-correlation-id': `load-setup-${runId}` },
      tags: { phase: 'setup' },
    },
  );
  const setupOk = check(response, { 'setup ok': (res) => res.status === 200 });
  if (!setupOk) {
    throw new Error(`load setup failed with status ${response.status}: ${(response.body || '').slice(0, 500)}`);
  }
  const body = JSON.parse(response.body || '{}');
  if (!Array.isArray(body.walletIds) || body.walletIds.length < 2) {
    throw new Error('load setup did not return enough wallets');
  }
  return { walletIds: body.walletIds };
}

export default function transfer(data) {
  const ids = data.walletIds;
  // Each VU owns a disjoint wallet pair. Adjacent, rotating pairs made many VUs
  // contend for the same FOR UPDATE wallet rows and inflated p50/p95 latency.
  const pairCount = Math.max(1, Math.floor(ids.length / 2));
  const pair = (__VU - 1) % pairCount;
  const source = ids[pair * 2];
  const destination = ids[pair * 2 + 1];
  const key = `k6-${runId}-${__VU}-${__ITER}`;

  transferAttempts.add(1);
  const response = http.post(
    `${baseUrl}/transfers`,
    JSON.stringify({
      sourceWalletId: source,
      destinationWalletId: destination,
      amountMinor,
      currency: 'USD',
      correlationId: `${runId}-${__VU}-${__ITER}`,
    }),
    {
      headers: {
        'content-type': 'application/json',
        'idempotency-key': key,
        'x-correlation-id': `${runId}-${__VU}-${__ITER}`,
      },
      tags: { phase: 'transfer' },
    },
  );

  const accepted = response.status === 201 || response.status === 200;
  check(response, { 'transfer accepted': () => accepted });
  if (accepted) transferAccepted.add(1);
  if (response.status === 0) {
    timeouts.add(1);
    networkErrors.add(1);
  } else if (response.status >= 500) {
    errors5xx.add(1);
  } else if (response.status >= 400) {
    errors4xx.add(1);
  }

  if (requestsPerVuPerSecond > 0) {
    sleep(1 / requestsPerVuPerSecond);
  }
}

export function handleSummary(data) {
  const durationValues = data.metrics.http_req_duration?.values ?? {};
  const httpValues = data.metrics.http_reqs?.values ?? {};
  const attempts = data.metrics.transfer_attempts?.values?.count ?? 0;
  const accepted = data.metrics.transfer_accepted?.values?.count ?? 0;
  const summary = {
    scenario,
    runId,
    generatedAt: new Date().toISOString(),
    target: baseUrl,
    config: {
      executor: profile.executor,
      vus: profile.vus ?? vus,
      iterations: profile.iterations ?? null,
      duration: profile.duration ?? null,
      maxVus: profile.maxVus ?? maxVus,
      requestsPerVuPerSecond,
      amountMinor,
      seed,
      walletCount: wallets,
      maxErrorRate,
    },
    iterations: data.metrics.iterations?.values?.count ?? 0,
    transferAttempts: attempts,
    httpAttemptsIncludingSetup: httpValues.count ?? 0,
    successfulRequests: accepted,
    failedRequests: attempts - accepted,
    requestsPerSecond: httpValues.rate ?? 0,
    latency: {
      p50: durationValues['p(50)'] ?? durationValues.med ?? 0,
      p90: durationValues['p(90)'] ?? 0,
      p95: durationValues['p(95)'] ?? 0,
      p99: durationValues['p(99)'] ?? 0,
      unit: 'ms',
    },
    timeouts: data.metrics.timeouts?.values?.count ?? 0,
    errors: {
      network: data.metrics.network_errors?.values?.count ?? 0,
      client: data.metrics.errors_4xx?.values?.count ?? 0,
      server: data.metrics.errors_5xx?.values?.count ?? 0,
    },
    thresholds: {
      ...(data.metrics.http_req_failed?.thresholds ?? {}),
      ...(data.metrics.http_req_duration?.thresholds ?? {}),
    },
  };

  const text = [
    `Scenario: ${summary.scenario}`,
    `Target: ${summary.target}`,
    `Completed iterations: ${summary.iterations}`,
    `Transfer attempts: ${summary.transferAttempts}`,
    `Successful: ${summary.successfulRequests}`,
    `Failed: ${summary.failedRequests}`,
    `RPS: ${summary.requestsPerSecond.toFixed(2)}`,
    `Latency ms p50/p90/p95/p99: ${summary.latency.p50}/${summary.latency.p90}/${summary.latency.p95}/${summary.latency.p99}`,
    `Timeouts: ${summary.timeouts}`,
    `Errors network/client/server: ${summary.errors.network}/${summary.errors.client}/${summary.errors.server}`,
    '',
  ].join('\n');

  const file = __ENV.SUMMARY_FILE || `artifacts/load/${scenario}-${runId}.json`;
  return { [file]: JSON.stringify(summary, null, 2), stdout: text };
}
