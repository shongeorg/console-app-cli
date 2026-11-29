import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { env } from "@finflow/config";
import { AppError, assertInternalCall, createHealthActions } from "@finflow/shared";
import Redis from "ioredis";
import { jwtVerify } from "jose";
import type { Context, Service, ServiceBroker, ServiceSchema } from "moleculer";
import SocketIOService, { type SocketMoleculerIO } from "moleculer-io";

export const serviceName = "realtime";
export const namespace = "/";
export const memberOrganizationsAction = "organization.memberOrganizations";

/** The only event names this service is allowed to expose to browsers. */
export const realtimeEvents = [
  "payment.created",
  "transaction.created",
  "ledger.entry.created",
  "ledger.posted",
  "subscription.changed",
  "notification.created",
] as const;

export type RealtimeEventName = (typeof realtimeEvents)[number];
export type AuthUser = { id: string; email?: string };
export type EventEnvelope = {
  id: string;
  event: RealtimeEventName;
  payload: Record<string, unknown>;
  timestamp: string;
};
export type PublishResult =
  | { delivered: true; eventId: string; rooms: string[] }
  | { delivered: false; reason: "duplicate" | "no-target"; eventId?: string };

type SocketState = {
  user: AuthUser;
  token: string;
  organizations: Set<string>;
  joinedOrganizations: Set<string>;
};

type SocketIoLike = {
  of(name: string): {
    fetchSockets(): Promise<Array<{ id: string; rooms: Set<string> }>>;
    in(room: string): { allSockets(): Promise<Set<string>> };
    to(room: string): { emit(event: string, ...args: unknown[]): void };
  };
  close(callback?: (error?: Error) => void): void;
};

export type FanoutMessage = {
  sourceNodeId: string;
  namespace: string;
  event: RealtimeEventName;
  args: unknown[];
  rooms: string[];
};

type RealtimeService = Service & {
  io?: SocketIoLike;
  initSocketIO(server: Server, options?: unknown): void;
  socketJoinRooms(socket: object, rooms: string | string[]): void;
  socketLeaveRoom(socket: object, room: string): void;
};

type HealthResult = {
  status?: string;
  ready?: boolean;
  [key: string]: unknown;
};
type HealthActionFunction = (this: Service) => Promise<HealthResult>;

const secret = new TextEncoder().encode(env.JWT_SECRET);
const allowedEvents: ReadonlySet<string> = new Set<string>(realtimeEvents);
const dedupTtlMs = 5 * 60_000;
const dedupKeyPrefix = "finflow:realtime:event:";
const presencePrefix = "finflow:realtime:presence:";
const maxStringLength = 512;

/** Never forward whole Moleculer payloads; pick only explicitly safe, flat fields. */
const payloadKeys: Record<RealtimeEventName, readonly string[]> = {
  "payment.created": [
    "paymentId",
    "organizationId",
    "sourceAccountId",
    "destinationAccountId",
    "amountMinor",
    "currency",
    "correlationId",
    "status",
  ],
  "transaction.created": [
    "transactionId",
    "paymentId",
    "organizationId",
    "sourceAccountId",
    "destinationAccountId",
    "amountMinor",
    "currency",
    "correlationId",
    "status",
  ],
  "ledger.entry.created": [
    "transactionId",
    "paymentId",
    "organizationId",
    "amountMinor",
    "currency",
    "correlationId",
  ],
  "ledger.posted": [
    "transactionId",
    "organizationId",
    "amountMinor",
    "currency",
    "correlationId",
    "postedAt",
  ],
  "subscription.changed": ["subscriptionId", "organizationId", "status", "plan", "correlationId"],
  "notification.created": [
    "notificationId",
    "organizationId",
    "userId",
    "type",
    "title",
    "createdAt",
    "correlationId",
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function userRoom(userId: string): string {
  return `user:${userId}`;
}

function orgRoom(organizationId: string): string {
  return `org:${organizationId}`;
}

function normalizeOrganizationId(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) return undefined;
  if (value.includes("\0")) return undefined;
  return value;
}

function stringIds(values: readonly unknown[]): string[] {
  const ids: string[] = [];
  for (const value of values) {
    const id = normalizeOrganizationId(value);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function normalizeMembershipResult(result: unknown): string[] | undefined {
  if (Array.isArray(result)) return stringIds(result);
  if (!isRecord(result)) return undefined;
  if (Array.isArray(result.organizationIds)) return stringIds(result.organizationIds);
  if (Array.isArray(result.items)) {
    return stringIds(
      result.items.map((item) => {
        if (!isRecord(item)) return undefined;
        return item.organizationId ?? item.id;
      }),
    );
  }
  if (isRecord(result.memberships)) return stringIds(Object.keys(result.memberships));
  return undefined;
}

async function resolveOrganizationIdsFromList(
  broker: ServiceBroker,
  token: string,
): Promise<string[]> {
  const organizationIds = new Set<string>();
  const limit = 100;
  for (let offset = 0; offset < 10_000; offset += limit) {
    const result = await broker.call<unknown, { limit: number; offset: number }>(
      "organization.list",
      { limit, offset },
      { meta: { accessToken: token }, timeout: 3000, retries: 0 },
    );
    if (!isRecord(result) || !Array.isArray(result.items)) {
      throw new AppError("UNAUTHORIZED", "Unable to resolve organization membership", 401);
    }
    for (const item of result.items as unknown[]) {
      if (!isRecord(item)) continue;
      const id = normalizeOrganizationId(item.id);
      if (id) organizationIds.add(id);
    }
    if ((result.items as unknown[]).length < limit) break;
  }
  return [...organizationIds];
}

/**
 * Preferred path is the internal `organization.memberOrganizations` action.
 * Until that action exists, `organization.list` (which authenticates the same JWT
 * through @finflow/shared) is used as a safe fallback. `identity.get` alone is
 * deliberately not used: it proves identity, not org membership.
 */
async function resolveOrganizationIds(
  broker: ServiceBroker,
  user: AuthUser,
  token: string,
): Promise<string[]> {
  try {
    const result = await broker.call<unknown, { userId: string }>(
      memberOrganizationsAction,
      { userId: user.id },
      { meta: { internal: true }, timeout: 3000, retries: 0 },
    );
    const ids = normalizeMembershipResult(result);
    if (ids) return ids;
  } catch {
    // Fall back below; absence of the internal action must not grant rooms.
  }
  return resolveOrganizationIdsFromList(broker, token);
}

async function verifyAccessToken(token: string): Promise<AuthUser> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: "finflow",
    });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      throw new Error("Missing subject");
    }
    const user: AuthUser = { id: payload.sub };
    if (typeof payload.email === "string" && payload.email.length > 0) {
      user.email = payload.email.slice(0, 256);
    }
    return user;
  } catch {
    throw new AppError("UNAUTHORIZED", "Invalid or expired access token", 401);
  }
}

async function verifyIdentity(
  broker: ServiceBroker,
  claims: AuthUser,
  token: string,
): Promise<AuthUser> {
  try {
    const profile = await broker.call<unknown, { id: string }>(
      "identity.get",
      { id: claims.id },
      { meta: { accessToken: token }, timeout: 3000, retries: 0 },
    );
    if (!isRecord(profile) || profile.id !== claims.id) throw new Error("Identity mismatch");
    const user: AuthUser = { id: claims.id };
    if (typeof profile.email === "string" && profile.email.length > 0) {
      user.email = profile.email.slice(0, 256);
    }
    return user;
  } catch {
    throw new AppError("UNAUTHORIZED", "Invalid or expired access token", 401);
  }
}

function extractToken(socket: SocketMoleculerIO): string | undefined {
  const auth = socket.handshake.auth as Record<string, unknown> | undefined;
  if (auth && typeof auth.token === "string" && auth.token.trim().length > 0) {
    return auth.token.trim();
  }
  const authorization = socket.handshake.headers.authorization;
  if (typeof authorization === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function parseRequestedOrganizations(payload: unknown): string[] | undefined {
  if (Array.isArray(payload)) return stringIds(payload);
  if (!isRecord(payload)) return undefined;
  const requested = payload.organizationIds ?? payload.organizations ?? payload.organizationId;
  if (Array.isArray(requested)) return stringIds(requested);
  const id = normalizeOrganizationId(requested);
  return id ? [id] : undefined;
}

function sanitizeValue(value: unknown): string | number | boolean | null | undefined {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return value.slice(0, maxStringLength);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

function sanitizePayload(
  eventName: RealtimeEventName,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const key of payloadKeys[eventName]) {
    const value = sanitizeValue(payload[key]);
    if (value !== undefined) safe[key] = value;
  }
  return safe;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function eventIdFor(
  eventName: RealtimeEventName,
  payload: Record<string, unknown>,
  safePayload: Record<string, unknown>,
  explicitEventId?: string,
): string {
  if (explicitEventId && explicitEventId.trim().length > 0) {
    return explicitEventId.trim().slice(0, maxStringLength);
  }
  for (const key of [
    "eventId",
    "id",
    "paymentId",
    "transactionId",
    "notificationId",
    "subscriptionId",
    "correlationId",
  ]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim().slice(0, maxStringLength);
    }
  }
  return createHash("sha256")
    .update(`${eventName}:${stableStringify(safePayload)}`)
    .digest("hex")
    .slice(0, 32);
}

function targetRooms(eventName: RealtimeEventName, safePayload: Record<string, unknown>): string[] {
  const organizationId = normalizeOrganizationId(safePayload.organizationId);
  const userId = normalizeOrganizationId(safePayload.userId);
  // User-scoped notifications must not be leaked to the whole organization.
  if ((eventName === "notification.created" || eventName === "subscription.changed") && userId) {
    return [userRoom(userId)];
  }
  if (organizationId) return [orgRoom(organizationId)];
  return [];
}

function socketError(error: unknown): Record<string, unknown> {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message, status: error.status };
  }
  return { code: "INTERNAL", message: "Unable to complete subscription" };
}

/**
 * Parse a cross-node fanout message. Every node receives every message from
 * Redis pub/sub and emits it only to its own local sockets in the target rooms.
 */
export function parseFanoutMessage(raw: string): FanoutMessage | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  if (
    typeof value.sourceNodeId !== "string" ||
    typeof value.namespace !== "string" ||
    typeof value.event !== "string" ||
    !allowedEvents.has(value.event) ||
    !Array.isArray(value.args) ||
    !Array.isArray(value.rooms) ||
    value.rooms.some((room) => typeof room !== "string")
  ) {
    return undefined;
  }
  return {
    sourceNodeId: value.sourceNodeId,
    namespace: value.namespace,
    event: value.event as RealtimeEventName,
    args: value.args,
    rooms: value.rooms as string[],
  };
}

/** Emit to each room independently: rooms are alternatives, not an intersection. */
export function deliverFanout(service: RealtimeService, message: FanoutMessage): void {
  if (!service.io) return;
  const target = service.io.of(message.namespace);
  for (const room of new Set(message.rooms)) {
    if (room.startsWith("user:") || room.startsWith("org:")) {
      target.to(room).emit(message.event, ...message.args);
    }
  }
}

function bridgeEvent(eventName: RealtimeEventName) {
  return async function bridge(ctx: Context<Record<string, unknown>>): Promise<void> {
    const payload = isRecord(ctx.params) ? ctx.params : {};
    const params: Record<string, unknown> = { eventName, payload };
    if (typeof payload.eventId === "string") params.eventId = payload.eventId;
    await ctx.call<PublishResult, Record<string, unknown>>("realtime.publish", params, {
      meta: { internal: true },
    });
  };
}

async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  broker: ServiceBroker | undefined,
): Promise<void> {
  const path = (req.url ?? "/").split("?")[0];
  const send = (status: number, body: Record<string, unknown>): void => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };

  if (req.method !== "GET" || (path !== "/health" && path !== "/ready")) {
    send(404, { error: "NOT_FOUND" });
    return;
  }
  if (!broker) {
    send(503, { ready: false, error: "Service not started" });
    return;
  }

  const action = path.slice(1);
  try {
    const result = await broker.call<HealthResult>(`${serviceName}.${action}`);
    const healthy = action === "health" ? result.status === "ok" : result.ready === true;
    send(healthy ? 200 : 503, result);
  } catch (error) {
    send(503, {
      ready: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export type RealtimeBootstrap = {
  server: Server;
  schema: ServiceSchema;
};

export function createRealtimeService(): RealtimeBootstrap {
  let brokerRef: ServiceBroker | undefined;
  let serviceRef: RealtimeService | undefined;
  let redis: Redis | undefined;
  let subscriber: Redis | undefined;
  let presenceTimer: NodeJS.Timeout | undefined;
  const presenceSockets = new Map<string, string>();
  const memoryDedupe = new Map<string, number>();
  const socketStates = new WeakMap<object, SocketState>();

  const server = createServer((req, res) => {
    void handleHttpRequest(req, res, brokerRef);
  });

  async function claimEvent(id: string): Promise<boolean> {
    const key = `${dedupKeyPrefix}${id}`;
    if (redis) {
      try {
        const result = await redis.set(key, "1", "EX", Math.ceil(dedupTtlMs / 1000), "NX");
        if (result === "OK") return true;
        if (result === null) return false;
      } catch {
        redis.disconnect();
        redis = undefined;
      }
    }

    const now = Date.now();
    const expiresAt = memoryDedupe.get(key);
    if (expiresAt !== undefined && expiresAt > now) return false;
    if (memoryDedupe.size > 10_000) {
      for (const [storedKey, storedExpiry] of memoryDedupe) {
        if (storedExpiry <= now) memoryDedupe.delete(storedKey);
      }
    }
    memoryDedupe.set(key, now + dedupTtlMs);
    return true;
  }

  async function touchPresence(userId: string, socketId: string): Promise<void> {
    presenceSockets.set(socketId, userId);
    if (!redis) return;
    const key = `${presencePrefix}${userId}:${socketId}`;
    try {
      await redis.set(
        key,
        JSON.stringify({ userId, socketId, seenAt: new Date().toISOString() }),
        "EX",
        env.REALTIME_PRESENCE_TTL_SECONDS,
      );
    } catch {
      // Presence is ephemeral; losing it must not break the connection.
    }
  }

  async function clearPresence(socketId: string): Promise<void> {
    const userId = presenceSockets.get(socketId);
    presenceSockets.delete(socketId);
    if (!redis || !userId) return;
    try {
      await redis.del(`${presencePrefix}${userId}:${socketId}`);
    } catch {
      // Best-effort cleanup; the TTL will expire the key anyway.
    }
  }

  async function emitEvent(
    service: RealtimeService,
    eventName: RealtimeEventName,
    payload: Record<string, unknown>,
    explicitEventId?: string,
  ): Promise<PublishResult> {
    const safePayload = sanitizePayload(eventName, payload);
    const rooms = targetRooms(eventName, safePayload);
    if (rooms.length === 0) {
      return { delivered: false, reason: "no-target" };
    }

    const id = eventIdFor(eventName, payload, safePayload, explicitEventId);
    const dedupeKey = createHash("sha256").update(`${eventName}:${id}`).digest("hex");
    if (!(await claimEvent(dedupeKey))) {
      return { delivered: false, reason: "duplicate", eventId: id };
    }

    const envelope: EventEnvelope = {
      id,
      event: eventName,
      payload: safePayload,
      timestamp: new Date().toISOString(),
    };
    const message: FanoutMessage = {
      sourceNodeId: service.broker.nodeID,
      namespace,
      event: eventName,
      args: [envelope],
      rooms,
    };
    if (redis) {
      await redis.publish(env.REALTIME_FANOUT_CHANNEL, JSON.stringify(message));
      // Pub/sub subscribers skip their own node, so deliver locally here.
      deliverFanout(service, message);
    } else {
      // Single-node fallback. Multi-node deployments require the Redis channel.
      await service.broker.call("realtime.broadcast", {
        namespace,
        event: eventName,
        args: [envelope],
        rooms,
      });
    }
    return { delivered: true, eventId: id, rooms };
  }

  const subscribeHandler = async function subscribe(
    this: SocketMoleculerIO<AuthUser>,
    payload: unknown,
    ack?: (error: unknown, result?: unknown) => void,
  ): Promise<void> {
    const service = serviceRef;
    const state = socketStates.get(this);
    if (!service || !state) {
      ack?.(socketError(new AppError("UNAUTHORIZED", "Connection not authenticated", 401)));
      return;
    }

    const requested = parseRequestedOrganizations(payload);
    if (!requested) {
      ack?.(
        socketError(
          new AppError("VALIDATION_ERROR", "organizationIds must be an id or a list of ids", 400),
        ),
      );
      return;
    }

    try {
      // Re-resolve from the verified token, never from a client-supplied org id.
      const refreshed = await resolveOrganizationIds(service.broker, state.user, state.token);
      state.organizations = new Set(refreshed);

      const forbidden = requested.find((id) => !state.organizations.has(id));
      if (forbidden) {
        throw new AppError("FORBIDDEN", "No access to requested organization", 403);
      }

      for (const id of [...state.joinedOrganizations]) {
        if (!state.organizations.has(id)) {
          service.socketLeaveRoom(this, orgRoom(id));
          state.joinedOrganizations.delete(id);
        }
      }
      const toJoin = requested.filter((id) => !state.joinedOrganizations.has(id));
      if (toJoin.length > 0) {
        service.socketJoinRooms(this, toJoin.map(orgRoom));
        for (const id of toJoin) state.joinedOrganizations.add(id);
      }

      ack?.(null, { organizationIds: [...state.joinedOrganizations] });
    } catch (error) {
      ack?.(socketError(error));
    }
  };

  const baseHealthActions = createHealthActions(serviceName, {
    readiness: () => Boolean(serviceRef?.io),
  });
  const baseHealth = baseHealthActions.health as unknown as HealthActionFunction;
  const baseReady = baseHealthActions.ready as unknown as HealthActionFunction;

  const schema: ServiceSchema = {
    name: serviceName,
    mixins: [SocketIOService as unknown as ServiceSchema],
    settings: {
      port: env.PORT,
      io: {
        options: {
          path: "/socket.io",
          serveClient: false,
          cors: { origin: true, methods: ["GET", "POST"] },
        },
        namespaces: {
          [namespace]: {
            authorization: true,
            events: {
              // Clients may only use the explicit `subscribe` event below;
              // arbitrary Moleculer action calls from sockets are disabled.
              call: { whitelist: [] },
              subscribe: subscribeHandler,
            },
          },
        },
      },
      logClientConnection: "debug",
    } as NonNullable<ServiceSchema["settings"]>,
    created() {
      brokerRef = this.broker;
      serviceRef = this as unknown as RealtimeService;

      // moleculer-io documents initSocketIO(server) for attaching to an existing
      // HTTP server; settings.port is only metadata in this deployment because
      // the same PORT must also serve /health and /ready.
      serviceRef.initSocketIO(server);

      const options = {
        lazyConnect: true,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        retryStrategy: () => null,
      };
      const client = new Redis(env.REDIS_URL, options);
      client.on("error", () => {
        if (redis === client) redis = undefined;
      });
      redis = client;

      // Pub/sub needs a dedicated connection: a subscribed client cannot publish.
      const fanoutClient = new Redis(env.REDIS_URL, options);
      fanoutClient.on("error", () => {
        if (subscriber === fanoutClient) subscriber = undefined;
      });
      fanoutClient.on("message", (channel, raw) => {
        if (channel !== env.REALTIME_FANOUT_CHANNEL) return;
        const message = parseFanoutMessage(raw);
        const service = serviceRef;
        if (!message || !service || message.sourceNodeId === service.broker.nodeID) {
          // Re-delivering on the source node would duplicate the local emit.
          return;
        }
        try {
          deliverFanout(service, message);
        } catch (error) {
          this.logger.warn("Realtime fanout delivery failed", error);
        }
      });
      subscriber = fanoutClient;
    },
    async started() {
      const client = redis;
      if (!client) return;
      try {
        await client.connect();
        await client.ping();
      } catch {
        if (redis === client) redis = undefined;
        client.disconnect();
        this.logger.warn("Redis dedupe/fanout unavailable; using single-node fallback");
      }

      const fanoutClient = subscriber;
      if (fanoutClient) {
        try {
          await fanoutClient.connect();
          await fanoutClient.subscribe(env.REALTIME_FANOUT_CHANNEL);
        } catch {
          if (subscriber === fanoutClient) subscriber = undefined;
          fanoutClient.disconnect();
          this.logger.warn("Redis fanout unavailable; using single-node fallback");
        }
      }

      presenceTimer = setInterval(
        () => {
          for (const [socketId, userId] of presenceSockets) {
            void touchPresence(userId, socketId);
          }
        },
        Math.max(15_000, (env.REALTIME_PRESENCE_TTL_SECONDS * 1000) / 2),
      );
      presenceTimer.unref?.();
    },
    async stopped() {
      if (presenceTimer) clearInterval(presenceTimer);
      presenceTimer = undefined;
      const fanoutClient = subscriber;
      subscriber = undefined;
      if (fanoutClient) {
        try {
          await fanoutClient.quit();
        } catch {
          fanoutClient.disconnect();
        }
      }
      const client = redis;
      redis = undefined;
      if (client) {
        try {
          await client.quit();
        } catch {
          client.disconnect();
        }
      }
      // moleculer-io closes its own Server; this is only a safety net.
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    actions: {
      async health() {
        const result = await baseHealth.call(this);
        const attached = Boolean((this as RealtimeService).io);
        return {
          ...result,
          status: attached ? "ok" : "unavailable",
          websocket: attached,
        };
      },
      async ready() {
        const result = await baseReady.call(this);
        const attached = Boolean((this as RealtimeService).io);
        return {
          ...result,
          ready: result.ready === true && attached,
          websocket: attached,
          dedupe: redis ? "redis" : "memory",
          fanout: subscriber ? "redis" : "single-node",
          presence: presenceSockets.size,
        };
      },
      async publish(ctx: Context<{ eventName?: unknown; payload?: unknown; eventId?: unknown }>) {
        assertInternalCall(ctx);
        const { eventName, payload } = ctx.params;
        if (typeof eventName !== "string" || !allowedEvents.has(eventName)) {
          throw new AppError("VALIDATION_ERROR", "Unsupported realtime event", 400);
        }
        if (!isRecord(payload)) {
          throw new AppError("VALIDATION_ERROR", "payload must be an object", 400);
        }
        const explicitEventId =
          typeof ctx.params.eventId === "string" ? ctx.params.eventId : undefined;
        return emitEvent(
          this as unknown as RealtimeService,
          eventName as RealtimeEventName,
          payload,
          explicitEventId,
        );
      },
      async connections(
        ctx: Context<{ namespace?: unknown; room?: unknown; organizationId?: unknown }>,
      ) {
        assertInternalCall(ctx);
        const service = this as unknown as RealtimeService;
        if (!service.io) return { namespace, room: null, count: 0, connections: [] };

        const targetNamespace =
          typeof ctx.params.namespace === "string" ? ctx.params.namespace : namespace;
        const requestedRoom =
          typeof ctx.params.room === "string"
            ? ctx.params.room
            : typeof ctx.params.organizationId === "string"
              ? orgRoom(ctx.params.organizationId)
              : undefined;
        const selected = service.io.of(targetNamespace);
        const sockets = await selected.fetchSockets();
        const connections = sockets
          .filter((socket) => !requestedRoom || socket.rooms.has(requestedRoom))
          .map((socket) => ({ id: socket.id, rooms: [...socket.rooms] }));
        return {
          namespace: targetNamespace,
          room: requestedRoom ?? null,
          count: connections.length,
          connections,
        };
      },
    },
    events: {
      "payment.created": bridgeEvent("payment.created"),
      "transaction.created": bridgeEvent("transaction.created"),
      "ledger.entry.created": bridgeEvent("ledger.entry.created"),
      "ledger.posted": bridgeEvent("ledger.posted"),
      "subscription.changed": bridgeEvent("subscription.changed"),
      "notification.created": bridgeEvent("notification.created"),
    },
    methods: {
      async socketAuthorize(socket: SocketMoleculerIO) {
        const service = this as RealtimeService;
        const token = extractToken(socket);
        if (!token) throw new AppError("UNAUTHORIZED", "Bearer token required", 401);

        const claims = await verifyAccessToken(token);
        const user = await verifyIdentity(service.broker, claims, token);
        const organizationIds = await resolveOrganizationIds(service.broker, user, token);
        const state: SocketState = {
          user,
          token,
          organizations: new Set(organizationIds),
          joinedOrganizations: new Set(organizationIds),
        };
        socketStates.set(socket, state);

        const socketId =
          typeof (socket as { id?: unknown }).id === "string"
            ? (socket as { id: string }).id
            : "unknown";
        await touchPresence(user.id, socketId);

        service.socketJoinRooms(socket, [userRoom(user.id), ...organizationIds.map(orgRoom)]);
        socket.once("disconnect", () => {
          socketStates.delete(socket);
          void clearPresence(socketId);
        });
        return user;
      },
    },
  };

  return { server, schema };
}
