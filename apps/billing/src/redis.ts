import { env } from "@finflow/config";
import { AppError } from "@finflow/shared";
import Redis from "ioredis";

export type QuotaDecision = {
  allowed: boolean;
  used: number;
  reserved: number;
  projected: number;
};

type QuotaScope = {
  organizationId: string;
  metric: string;
  periodEnd: Date;
};

const RESERVE_SCRIPT = `
local fields = redis.call("HGETALL", KEYS[1])
local reserved = 0
for i = 1, #fields, 2 do
  if fields[i] ~= "durable" and fields[i] ~= ARGV[4] then
    local value = tonumber(fields[i + 1])
    if value then reserved = reserved + value end
  end
end
local durable = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local quantity = tonumber(ARGV[3])
redis.call("HSET", KEYS[1], "durable", ARGV[1])
local projected = durable + reserved + quantity
local allowed = limit < 0 or projected <= limit
if allowed then redis.call("HSET", KEYS[1], ARGV[4], ARGV[3]) end
redis.call("EXPIRE", KEYS[1], ARGV[5])
return { allowed and 1 or 0, projected, reserved }
`;

const RELEASE_SCRIPT = `
redis.call("HDEL", KEYS[1], ARGV[2])
redis.call("HSET", KEYS[1], "durable", ARGV[1])
redis.call("EXPIRE", KEYS[1], ARGV[3])
return 1
`;

const RECONCILE_SCRIPT = `
redis.call("HSET", KEYS[1], "durable", ARGV[1])
redis.call("EXPIRE", KEYS[1], ARGV[2])
return 1
`;

let client: Redis | undefined;

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/rediss?:\/\/[^\s]+/gi, "redis://<redacted>").slice(0, 200);
}

function createClient(): Redis {
  const instance = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    retryStrategy: () => null,
  });
  instance.on("error", () => undefined);
  return instance;
}

async function withRedis<T>(operation: (redis: Redis) => Promise<T>): Promise<T> {
  let instance = client;
  if (!instance || instance.status === "end") {
    instance?.disconnect();
    instance = createClient();
    client = instance;
  }
  if (instance.status === "wait") {
    try {
      await instance.connect();
    } catch (error) {
      instance.disconnect();
      client = undefined;
      throw new AppError(
        "SERVICE_UNAVAILABLE",
        `Redis is unavailable: ${describeError(error)}`,
        503,
      );
    }
  }
  if (instance.status !== "ready") {
    throw new AppError("SERVICE_UNAVAILABLE", `Redis is ${instance.status}`, 503);
  }
  try {
    return await operation(instance);
  } catch (error) {
    instance.disconnect();
    client = undefined;
    throw new AppError("SERVICE_UNAVAILABLE", `Redis request failed: ${describeError(error)}`, 503);
  }
}

function quotaKey(scope: QuotaScope): string {
  return `finflow:quota:${scope.organizationId}:${scope.metric}:${Math.floor(
    scope.periodEnd.getTime() / 1000,
  )}`;
}

function ttlSeconds(periodEnd: Date): number {
  return Math.max(1, Math.ceil((periodEnd.getTime() - Date.now()) / 1000));
}

function numeric(value: unknown): number {
  return typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
}

/** Pure decision helper so quota math is testable without Redis. */
export function quotaDecision(input: {
  used: number;
  reserved: number;
  quantity: number;
  limit: number | null;
}): QuotaDecision {
  const projected = input.used + input.reserved + input.quantity;
  return {
    allowed: input.limit === null || projected <= input.limit,
    used: input.used,
    reserved: input.reserved,
    projected,
  };
}

/**
 * Atomically reserves a quantity for one idempotency key. Replaying the same
 * key overwrites its reservation instead of consuming quota twice. PostgreSQL
 * remains authoritative; a failed Redis call falls back to durable usage only.
 */
export async function reserveUsage(
  scope: QuotaScope,
  input: {
    idempotencyKey: string;
    quantity: number;
    durableUsed: number;
    limit: number | null;
  },
): Promise<QuotaDecision> {
  if (input.limit === null) {
    return quotaDecision({
      used: input.durableUsed,
      reserved: 0,
      quantity: input.quantity,
      limit: null,
    });
  }

  return withRedis(async (redis) => {
    const response = await redis.eval(
      RESERVE_SCRIPT,
      1,
      quotaKey(scope),
      String(input.durableUsed),
      String(input.limit),
      String(input.quantity),
      input.idempotencyKey,
      String(ttlSeconds(scope.periodEnd)),
    );
    const values = Array.isArray(response) ? response.map(numeric) : [];
    const [granted, projected, reserved] = values;
    if (
      granted === undefined ||
      projected === undefined ||
      reserved === undefined ||
      !Number.isFinite(granted) ||
      !Number.isFinite(projected) ||
      !Number.isFinite(reserved)
    ) {
      throw new Error("unexpected quota reservation response");
    }
    return {
      allowed: granted === 1,
      used: input.durableUsed,
      reserved,
      projected,
    };
  });
}

/** Releases a reservation once the durable usage record exists. */
export async function releaseUsageReservation(
  scope: QuotaScope,
  idempotencyKey: string,
  durableUsed = 0,
): Promise<void> {
  await withRedis(async (redis) => {
    await redis.eval(
      RELEASE_SCRIPT,
      1,
      quotaKey(scope),
      String(durableUsed),
      idempotencyKey,
      String(ttlSeconds(scope.periodEnd)),
    );
  });
}

/** Refreshes the cached durable baseline from PostgreSQL. */
export async function reconcileUsageCounter(scope: QuotaScope, durableUsed: number): Promise<void> {
  await withRedis(async (redis) => {
    await redis.eval(
      RECONCILE_SCRIPT,
      1,
      quotaKey(scope),
      String(durableUsed),
      String(ttlSeconds(scope.periodEnd)),
    );
  });
}

export function closeBillingRedis(): void {
  const instance = client;
  client = undefined;
  if (instance && instance.status !== "end") instance.disconnect();
}
