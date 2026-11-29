import { mkdir } from "node:fs/promises";
import path from "node:path";
import { assertLocalUrl, env } from "@lab/config";
import { errorText } from "@lab/shared";

type SseFrame = { id?: string; event?: string; data?: string };

type StreamClient = {
  index: number;
  controller: AbortController;
  closing: boolean;
  lastEventId: string;
  received: Set<string>;
  errors: string[];
  done: Promise<void>;
};

const runId = process.env.RUN_ID ?? new Date().toISOString().replace(/[:.]/g, "-");

function numberArg(name: string, fallback: number, min: number, max: number): number {
  const flag = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  const index = process.argv.indexOf(`--${name}`);
  const next = index >= 0 ? process.argv[index + 1] : undefined;
  const raw = flag?.split("=")[1] ?? next ?? String(fallback);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseFrame(frame: string): SseFrame | null {
  const result: SseFrame = {};
  for (const line of frame.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "id") result.id = value;
    if (field === "event") result.event = value;
    if (field === "data") result.data = value;
  }
  return result.data === undefined ? null : result;
}

async function consume(client: StreamClient, body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!client.controller.signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const parsed = parseFrame(frame);
        if (parsed?.id) client.lastEventId = parsed.id;
        if (parsed?.event === "transfer.posted.v1" && parsed.data) {
          try {
            const data = JSON.parse(parsed.data) as { transferId?: string };
            if (data.transferId) client.received.add(data.transferId);
          } catch {
            client.errors.push("malformed transfer.posted.v1 frame");
          }
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } catch (error) {
    if (!client.closing) client.errors.push(errorText(error));
  }
}

async function connect(
  streamUrl: string,
  index: number,
  lastEventId?: string,
): Promise<StreamClient> {
  const controller = new AbortController();
  const headers: Record<string, string> = { accept: "text/event-stream" };
  if (lastEventId) headers["last-event-id"] = lastEventId;
  const response = await fetch(new URL("/stream", streamUrl), {
    headers,
    signal: controller.signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`SSE connection ${index} failed with status ${response.status}`);
  }
  const client: StreamClient = {
    index,
    controller,
    closing: false,
    lastEventId: "",
    received: new Set<string>(),
    errors: [],
    done: Promise.resolve(),
  };
  client.done = consume(client, response.body);
  return client;
}

async function closeClient(client: StreamClient): Promise<void> {
  if (client.closing) return;
  client.closing = true;
  client.controller.abort();
  await client.done.catch(() => null);
}

async function assertService(url: string, label: string): Promise<void> {
  assertLocalUrl(url, label);
  const response = await fetch(new URL("/health", url), { signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error(`${label} health check returned ${response.status}`);
}

const apiUrl = env.LAB_API_URL.replace(/\/$/, "");
const streamUrl = env.LAB_STREAM_URL.replace(/\/$/, "");
const root = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
  "../../..",
);
const summaryRelative = `artifacts/load/stream-fanout-${runId}.json`;
const summaryAbsolute = path.join(root, summaryRelative);
const failures: string[] = [];

const clientsArg = numberArg("clients", 20, 2, 200);
const eventsArg = numberArg("events", 20, 1, 500);
const timeoutMs = numberArg("timeout-ms", 60_000, 5_000, 600_000);
const reconnectEvents = Math.max(2, Math.ceil(eventsArg / 4));
const clients: StreamClient[] = [];
let reconnectClient: StreamClient | null = null;
let posted: string[] = [];
let reconnectPosted: string[] = [];
let sentAt = new Map<string, number>();
const deliveredAt = new Map<string, number>();
let reconnect = {
  cursor: "",
  expected: [] as string[],
  received: [] as string[],
  duplicates: [] as string[],
  ok: false,
};

function percentiles(values: number[]): { p50: number; p95: number; max: number } {
  if (values.length === 0) return { p50: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (fraction: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))] ?? 0;
  return { p50: pick(0.5), p95: pick(0.95), max: sorted.at(-1) ?? 0 };
}

async function setupWallets(): Promise<[string, string]> {
  const response = await fetch(new URL("/load/setup", apiUrl), {
    method: "POST",
    headers: { "content-type": "application/json", "x-correlation-id": `fanout-setup-${runId}` },
    body: JSON.stringify({
      wallets: 2,
      seed: env.LAB_LOAD_SEED,
      openingBalanceMinor: "1000000000000",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`/load/setup returned ${response.status}`);
  const body = (await response.json()) as { walletIds?: string[] };
  const ids = body.walletIds ?? [];
  if (ids.length < 2) throw new Error("/load/setup did not return two wallets");
  return [ids[0] as string, ids[1] as string];
}

async function postTransfers(
  walletIds: [string, string],
  count: number,
  prefix: string,
): Promise<{ ids: string[]; sentAt: Map<string, number> }> {
  const ids: string[] = [];
  const timestamps = new Map<string, number>();
  for (let index = 0; index < count; index += 1) {
    const key = `fanout-${runId}-${prefix}-${index}`;
    const response = await fetch(new URL("/transfers", apiUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": key,
        "x-correlation-id": key,
      },
      body: JSON.stringify({
        sourceWalletId: walletIds[0],
        destinationWalletId: walletIds[1],
        amountMinor: "100",
        currency: "USD",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status !== 200 && response.status !== 201) {
      throw new Error(`transfer ${key} returned ${response.status}`);
    }
    const body = (await response.json()) as { id?: string };
    if (!body.id) throw new Error(`transfer ${key} response did not contain an id`);
    ids.push(body.id);
    timestamps.set(body.id, Date.now());
  }
  return { ids, sentAt: timestamps };
}

async function waitForDeliveries(
  targets: StreamClient[],
  ids: string[],
  deadline: number,
  recordDelivery: boolean,
): Promise<void> {
  while (Date.now() < deadline) {
    let complete = true;
    for (const id of ids) {
      if (recordDelivery && deliveredAt.has(id)) continue;
      if (targets.every((client) => client.received.has(id))) {
        if (recordDelivery) deliveredAt.set(id, Date.now());
      } else {
        complete = false;
      }
    }
    if (complete) return;
    await Bun.sleep(100);
  }
}

try {
  await assertService(apiUrl, "LAB_API_URL");
  await assertService(streamUrl, "LAB_STREAM_URL");
  const walletIds = await setupWallets();

  for (let index = 0; index < clientsArg; index += 1) {
    clients.push(await connect(streamUrl, index));
  }

  const first = await postTransfers(walletIds, eventsArg, "primary");
  posted = first.ids;
  sentAt = first.sentAt;
  const deadline = Date.now() + timeoutMs;
  await waitForDeliveries(clients, posted, deadline, true);

  const disconnected = clients[0];
  if (disconnected) await closeClient(disconnected);
  const second = await postTransfers(walletIds, reconnectEvents, "reconnect");
  reconnectPosted = second.ids;
  reconnect = {
    cursor: disconnected?.lastEventId ?? "",
    expected: reconnectPosted,
    received: [],
    duplicates: [],
    ok: false,
  };

  const remaining = clients.slice(1);
  await waitForDeliveries(remaining, reconnectPosted, Date.now() + timeoutMs, false);

  if (reconnect.cursor) {
    reconnectClient = await connect(streamUrl, clientsArg, reconnect.cursor);
    await waitForDeliveries([reconnectClient], reconnectPosted, Date.now() + timeoutMs, false);
    reconnect.received = reconnectPosted.filter((id) => reconnectClient?.received.has(id));
    reconnect.duplicates = posted.filter((id) => reconnectClient?.received.has(id));
    reconnect.ok =
      reconnect.received.length === reconnectPosted.length && reconnect.duplicates.length === 0;
  }

  for (const client of clients) {
    const missing = [...posted, ...reconnectPosted].filter((id) => !client.received.has(id));
    if (client.errors.length > 0) {
      failures.push(`client ${client.index} stream errors: ${client.errors.join("; ")}`);
    }
    if (client.closing) continue;
    if (missing.length > 0) {
      failures.push(`client ${client.index} missed ${missing.length} events`);
    }
  }
  if (!reconnect.ok) {
    failures.push(
      `cursor replay received ${reconnect.received.length}/${reconnect.expected.length} events with ${reconnect.duplicates.length} duplicates`,
    );
  }
} catch (error) {
  failures.push(errorText(error));
} finally {
  const openClients = [...clients];
  if (reconnectClient) openClients.push(reconnectClient);
  await Promise.all(openClients.map(closeClient));
}

const latencies = posted
  .filter((id) => deliveredAt.has(id) && sentAt.has(id))
  .map((id) => (deliveredAt.get(id) ?? 0) - (sentAt.get(id) ?? 0));
const report = {
  scenario: "stream-fanout",
  runId,
  generatedAt: new Date().toISOString(),
  target: { api: apiUrl, stream: streamUrl },
  config: { clients: clientsArg, events: eventsArg, reconnectEvents, timeoutMs },
  clientsConnected: clients.length,
  transfersPosted: posted.length,
  reconnectTransfersPosted: reconnectPosted.length,
  fanoutLatencyMs: percentiles(latencies),
  deliveredToAll: deliveredAt.size,
  reconnect,
  failures,
  ok: failures.length === 0,
};

await mkdir(path.dirname(summaryAbsolute), { recursive: true });
await Bun.write(summaryAbsolute, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Stream fan-out report: ${summaryRelative}`);
console.log(
  `clients=${clientsArg} events=${posted.length} deliveredToAll=${deliveredAt.size} reconnect=${reconnect.ok ? "ok" : "failed"}`,
);
for (const failure of failures) console.error(`FAIL: ${failure}`);
process.exitCode = failures.length === 0 ? 0 : 1;
