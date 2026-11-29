import { randomUUID } from "node:crypto";
import {
  closeRedis,
  createAccount,
  createFixtureWallets,
  getAccount,
  getRedis,
  getWalletCached,
} from "@lab/accounts";
import { queryWalletProjection } from "@lab/analytics";
import { env } from "@lab/config";
import {
  createAccountRequestSchema,
  createTransferRequestSchema,
  loadSetupSchema,
  transferQuerySchema,
} from "@lab/contracts";
import { getApiSql } from "@lab/database/bun-client";
import { getPosting, getWalletEntries } from "@lab/ledger";
import { createLogger, metrics, registry } from "@lab/observability";
import { DomainError, ValidationError } from "@lab/shared";
import { closeTransferSql, getTransfer, listTransfers, submitTransfer } from "@lab/transfers";
import { Elysia } from "elysia";

const log = createLogger("api-gateway");
const startedAt = new WeakMap<Request, number>();

function correlation(request: Request): string {
  return request.headers.get("x-correlation-id")?.trim() || randomUUID();
}

function routeName(request: Request): string {
  const path = new URL(request.url).pathname;
  return path.replace(/\/[0-9a-f_-]{6,}/gi, "/:id");
}

async function rateLimited(request: Request): Promise<boolean> {
  const started = performance.now();
  try {
    const redis = await getRedis();
    if (!redis) return false;

    const forwarded = request.headers.get("x-forwarded-for") ?? "local";
    const identity = forwarded.split(",")[0]?.trim() || "local";
    const minute = Math.floor(Date.now() / 60_000);
    const key = `ratelimit:${minute}:${identity}`;
    const current = await redis.incr(key).catch(() => 0);
    if (current === 1) await redis.expire(key, 70).catch(() => null);
    return current > env.LAB_RATE_LIMIT_PER_MINUTE;
  } finally {
    metrics.rateLimitDuration.observe((performance.now() - started) / 1000);
  }
}

function badRequest(message: string): never {
  throw new ValidationError(message);
}

function requireHeader(request: Request, name: string): string {
  const value = request.headers.get(name)?.trim();
  if (!value) badRequest(`${name} header is required`);
  return value;
}

function parseOrThrow<T>(
  schema: {
    safeParse: (value: unknown) => {
      success: boolean;
      data?: T;
      error?: { issues: Array<{ message: string }> };
    };
  },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    badRequest(result.error?.issues.map((issue) => issue.message).join("; ") ?? "invalid request");
  }
  return result.data as T;
}

export const app = new Elysia()
  .onRequest(({ request, set }) => {
    startedAt.set(request, performance.now());
    const id = correlation(request);
    set.headers["x-correlation-id"] = id;
  })
  .onBeforeHandle(async ({ request, set }) => {
    const path = new URL(request.url).pathname;
    if (path === "/metrics" || path === "/health" || path === "/ready") return;
    if (await rateLimited(request)) {
      metrics.rateLimitRejected.inc();
      set.status = 429;
      return { error: { code: "RATE_LIMITED", message: "local rate limit exceeded" } };
    }
  })
  .onAfterHandle(({ request, set }) => {
    const start = startedAt.get(request);
    if (start === undefined) return;
    const route = routeName(request);
    const status = String(set.status ?? 200);
    const method = request.method;
    metrics.httpRequests.inc({ method, route, status });
    metrics.httpDuration.observe({ method, route }, (performance.now() - start) / 1000);
  })
  .onError(({ request, set, error }) => {
    const start = startedAt.get(request);
    const route = routeName(request);
    if (start !== undefined) {
      metrics.httpRequests.inc({ method: request.method, route, status: "500" });
      metrics.httpDuration.observe(
        { method: request.method, route },
        (performance.now() - start) / 1000,
      );
    }
    if (error instanceof DomainError) {
      set.status = error.code === "NOT_FOUND" ? 404 : error.code === "CONFLICT" ? 409 : 400;
      return { error: { code: error.code, message: error.message } };
    }
    log.error({ err: (error as Error).message, route }, "unhandled request error");
    set.status = 500;
    return { error: { code: "INTERNAL", message: "internal error" } };
  })
  .get("/health", () => ({ ok: true, service: "api-gateway" }))
  .get("/ready", async () => {
    await getApiSql().unsafe("select 1");
    return { ok: true, database: true };
  })
  .get("/metrics", async ({ set }) => {
    set.headers["content-type"] = registry.contentType;
    return await registry.metrics();
  })
  .post("/accounts", async ({ request, body }) => {
    const parsed = parseOrThrow(createAccountRequestSchema, body);
    return createAccount(parsed, correlation(request));
  })
  .get("/accounts/:id", async ({ params }) => getAccount(params.id))
  .get("/wallets/:id", async ({ params }) => getWalletCached(params.id))
  .post("/transfers", async ({ request, body, set }) => {
    const parsed = parseOrThrow(createTransferRequestSchema, body);
    const key = requireHeader(request, "idempotency-key");
    const result = await submitTransfer({ ...parsed, idempotencyKey: key });
    set.status = 201;
    return result;
  })
  .get("/transfers/:id", async ({ params }) => getTransfer(params.id))
  .get("/transfers", async ({ request }) => {
    const query = transferQuerySchema.parse({
      status: new URL(request.url).searchParams.get("status") ?? undefined,
      limit: new URL(request.url).searchParams.get("limit") ?? undefined,
    });
    const rows = await listTransfers(query.limit);
    return { items: query.status ? rows.filter((row) => row.state === query.status) : rows };
  })
  .get("/ledger/transfers/:id", async ({ params }) => getPosting(params.id))
  .get("/ledger/wallets/:id/entries", async ({ params, request }) => {
    const limit = Number(new URL(request.url).searchParams.get("limit") ?? "50");
    return { items: await getWalletEntries(params.id, Number.isFinite(limit) ? limit : 50) };
  })
  .get("/analytics/wallets/:id", async ({ params, request }) => {
    const url = new URL(request.url);
    const day = url.searchParams.get("day");
    const limit = Number(url.searchParams.get("limit") ?? "50");
    return {
      items: await queryWalletProjection(params.id, day ? { day, limit } : { limit }),
    };
  })
  .post("/load/setup", async ({ body }) => {
    const input = parseOrThrow(loadSetupSchema, body);
    const walletIds = await createFixtureWallets(
      input.wallets,
      input.seed,
      input.openingBalanceMinor,
    );
    return { walletIds };
  });

export function startApi(): void {
  app.listen({ port: env.LAB_API_PORT, hostname: "127.0.0.1" });
  log.info({ port: env.LAB_API_PORT }, "api gateway started");
}

if (import.meta.main) {
  startApi();
}

export async function closeApi(): Promise<void> {
  await Promise.all([closeTransferSql(), closeRedis()]);
}

export type ApiApp = typeof app;
