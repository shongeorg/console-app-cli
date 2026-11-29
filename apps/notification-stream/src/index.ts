import { env } from "@lab/config";
import { type DomainEvent, parseDomainEvent } from "@lab/contracts";
import { createConsumer, waitForKafka } from "@lab/messaging";
import { createLogger, metrics, registry } from "@lab/observability";
import { errorText } from "@lab/shared";

const log = createLogger("notification-stream");

type BufferedEvent = { id: string; event: DomainEvent };
type Client = {
  queue: string[];
  controller: ReadableStreamDefaultController<Uint8Array>;
  heartbeat: ReturnType<typeof setInterval>;
  closed: boolean;
  flushing: boolean;
};

const clients = new Set<Client>();
const buffer: BufferedEvent[] = [];
let server: ReturnType<typeof Bun.serve> | null = null;
let consumer: ReturnType<typeof createConsumer> | null = null;

function sseFrame(event: BufferedEvent): string {
  return `id: ${event.id}\nevent: ${event.event.eventType}\ndata: ${JSON.stringify(event.event)}\n\n`;
}

function closeClient(client: Client): void {
  if (client.closed) return;
  client.closed = true;
  clearInterval(client.heartbeat);
  clients.delete(client);
  metrics.streamConnections.dec();
  try {
    client.controller.close();
  } catch {
    // connection may already be gone
  }
}

async function flush(client: Client): Promise<void> {
  if (client.flushing || client.closed) return;
  client.flushing = true;
  try {
    while (!client.closed && client.queue.length > 0) {
      const chunk = client.queue.shift();
      if (chunk === undefined) break;
      client.controller.enqueue(new TextEncoder().encode(chunk));
    }
  } catch {
    closeClient(client);
  } finally {
    client.flushing = false;
  }
}

function enqueue(client: Client, chunk: string): void {
  if (client.closed) return;
  if (client.queue.length >= env.LAB_STREAM_CLIENT_QUEUE_SIZE) {
    metrics.streamEventsDropped.inc();
    closeClient(client);
    return;
  }
  client.queue.push(chunk);
  void flush(client);
}

function broadcast(event: BufferedEvent): void {
  buffer.push(event);
  while (buffer.length > env.LAB_STREAM_BUFFER_SIZE) buffer.shift();
  const frame = sseFrame(event);
  for (const client of clients) enqueue(client, frame);
}

function replay(client: Client, lastEventId: string | null): void {
  if (!lastEventId) {
    for (const event of buffer.slice(-10)) enqueue(client, sseFrame(event));
    return;
  }
  // Replay only events strictly after the client's last seen event. An unknown
  // cursor is intentionally not replayed: older events would be duplicates.
  const cursor = buffer.findIndex((item) => item.id === lastEventId);
  if (cursor < 0) return;
  for (const event of buffer.slice(cursor + 1)) enqueue(client, sseFrame(event));
}

function streamResponse(request: Request): Response {
  let activeClient: Client | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const client: Client = {
        queue: [],
        controller,
        closed: false,
        flushing: false,
        heartbeat: setInterval(() => enqueue(client, ": heartbeat\n\n"), 15_000),
      };
      activeClient = client;
      clients.add(client);
      metrics.streamConnections.inc();
      enqueue(client, "retry: 2000\n\n");
      replay(client, request.headers.get("last-event-id"));
    },
    cancel() {
      if (activeClient) closeClient(activeClient);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "access-control-allow-origin": "*",
    },
  });
}

async function main(): Promise<void> {
  await waitForKafka();
  consumer = createConsumer(env.LAB_KAFKA_STREAM_CONSUMER_GROUP);
  await consumer.connect();
  await consumer.subscribe({ topic: env.LAB_KAFKA_TOPIC_TRANSFERS, fromBeginning: false });
  await consumer.subscribe({ topic: env.LAB_KAFKA_TOPIC_ACCOUNTS, fromBeginning: false });

  server = Bun.serve({
    port: env.LAB_STREAM_PORT,
    hostname: "127.0.0.1",
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/health") return Response.json({ ok: true, service: "notification-stream" });
      if (path === "/metrics") {
        return new Response(await registry.metrics(), {
          headers: { "content-type": registry.contentType },
        });
      }
      if (path === "/stream") return streamResponse(request);
      return new Response("Not found", { status: 404 });
    },
  });

  await consumer.run({
    eachMessage: async ({ topic, message }) => {
      try {
        const value = message.value?.toString("utf8");
        if (!value) return;
        const event = parseDomainEvent(JSON.parse(value));
        const id = event.eventId;
        broadcast({ id, event });
      } catch (error) {
        metrics.consumerFailures.inc({ topic });
        log.warn({ topic, err: errorText(error) }, "stream message skipped");
      }
    },
  });

  log.info({ port: env.LAB_STREAM_PORT, bufferSize: env.LAB_STREAM_BUFFER_SIZE }, "stream started");

  const shutdown = async () => {
    server?.stop();
    await consumer?.disconnect();
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

await main();
