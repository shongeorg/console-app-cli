import { env } from "@finflow/config";
import { AppError } from "@finflow/shared";
import Redis from "ioredis";

export type DependencyCheck = {
  ok: boolean;
  error?: string;
};

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
};

const WINDOW_SECONDS = 60;
const WINDOW_TTL_SECONDS = WINDOW_SECONDS + 5;

const RATE_LIMIT_SCRIPT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
return { current, redis.call("TTL", KEYS[1]) }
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

export async function checkRedis(): Promise<DependencyCheck> {
  try {
    await withRedis(async (redis) => {
      const response = await redis.ping();
      if (response !== "PONG") throw new Error("unexpected PING response");
    });
    return { ok: true };
  } catch (error) {
    const errorText = describeError(error);
    return { ok: false, ...(errorText ? { error: errorText } : {}) };
  }
}

export async function consumeRateLimit(input: {
  keyId: string;
  limit: number;
}): Promise<RateLimitResult> {
  const bucket = Math.floor(Date.now() / (WINDOW_SECONDS * 1000));
  const rateLimitKey = `finflow:rate-limit:api-key:${input.keyId}:${bucket}`;

  return withRedis(async (redis) => {
    const response = await redis.eval(
      RATE_LIMIT_SCRIPT,
      1,
      rateLimitKey,
      String(WINDOW_TTL_SECONDS),
    );
    const rawCurrent = Array.isArray(response) ? response[0] : undefined;
    const current =
      typeof rawCurrent === "number" || typeof rawCurrent === "string" ? Number(rawCurrent) : NaN;

    if (!Number.isFinite(current)) {
      throw new Error("unexpected rate-limit response");
    }

    return {
      allowed: current <= input.limit,
      remaining: Math.max(0, input.limit - current),
    };
  });
}

export function closeRedis(): void {
  const instance = client;
  client = undefined;
  if (instance && instance.status !== "end") {
    instance.disconnect();
  }
}
