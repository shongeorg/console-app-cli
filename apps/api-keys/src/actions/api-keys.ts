import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { apiKeys, db } from "@finflow/database";
import {
  AppError,
  assertInternalCall,
  conflict,
  constantTimeEqual,
  generateOpaqueToken,
  hashSecret,
  notFound,
  recordAudit,
  requireTenant,
} from "@finflow/shared";
import { and, count, desc, eq } from "drizzle-orm";
import type { Context } from "moleculer";
import { consumeRateLimit } from "../redis.js";

type Params = Record<string, unknown>;
type ApiKeyRow = typeof apiKeys.$inferSelect;

const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function readParams(ctx: Context): Params {
  const value: unknown = ctx.params;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Params;
  }
  return {};
}

function validation(message: string): AppError {
  return new AppError("VALIDATION_ERROR", message, 400);
}

function unauthorized(message: string): AppError {
  return new AppError("UNAUTHORIZED", message, 401);
}

function requiredString(value: unknown, field: string, max = 200): string {
  if (typeof value !== "string") throw validation(`${field} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length === 0) throw validation(`${field} is required`);
  if (trimmed.length > max) throw validation(`${field} must be at most ${max} characters`);
  return trimmed;
}

function optionalString(value: unknown, field: string, max = 200): string | undefined {
  if (value === undefined || value === null) return undefined;
  return requiredString(value, field, max);
}

function firstString(source: Params, fields: readonly string[]): string | undefined {
  for (const field of fields) {
    const value = source[field];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function integerInRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
  fallback?: number,
): number {
  if (value === undefined || value === null) {
    if (fallback === undefined) throw validation(`${field} is required`);
    return fallback;
  }
  const parsed = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw validation(`${field} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function stringArray(value: unknown, field: string, maxItems: number, maxLength: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw validation(`${field} must be an array`);

  const result: string[] = [];
  for (const item of value) {
    const normalized = requiredString(item, `${field} item`, maxLength);
    if (!result.includes(normalized)) result.push(normalized);
  }
  if (result.length > maxItems) throw validation(`${field} must contain at most ${maxItems} items`);
  return result;
}

function optionalDate(value: unknown, field: string): Date | undefined {
  if (value === undefined || value === null) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw validation(`${field} must be a valid date`);
  return date;
}

function optionalFutureDate(value: unknown, field: string): Date | undefined {
  const date = optionalDate(value, field);
  if (date && date.getTime() <= Date.now()) throw validation(`${field} must be in the future`);
  return date;
}

function normalizeIp(value: string): string {
  const withoutZone = value.split("%")[0] ?? value;
  if (withoutZone.startsWith("::ffff:")) return withoutZone.slice(7);
  return withoutZone;
}

function ipv6Groups(ip: string): string[] | undefined {
  const marker = ip.indexOf("::");
  if (marker === -1) {
    const groups = ip.split(":");
    return groups.length === 8 ? groups : undefined;
  }
  if (ip.indexOf("::", marker + 1) !== -1) return undefined;

  const leftText = ip.slice(0, marker);
  const rightText = ip.slice(marker + 2);
  const left = leftText.length === 0 ? [] : leftText.split(":");
  const right = rightText.length === 0 ? [] : rightText.split(":");
  const missing = 8 - left.length - right.length;
  if (missing < 1) return undefined;
  return [...left, ...Array.from({ length: missing }, () => "0"), ...right];
}

function ipToInteger(ip: string, family: 4 | 6): bigint {
  if (family === 4) {
    let value = 0n;
    for (const octet of ip.split(".")) {
      value = (value << 8n) | BigInt(Number(octet ?? "0"));
    }
    return value;
  }

  const groups = ipv6Groups(ip);
  if (groups?.length !== 8) throw validation("Invalid IP allowlist entry");
  let value = 0n;
  for (const group of groups) {
    const parsed = Number.parseInt(group || "0", 16);
    value = (value << 16n) | BigInt(parsed);
  }
  return value;
}

function parseAllowlistEntry(value: string): string {
  const parts = value.split("/");
  if (parts.length > 2) throw validation("Invalid IP allowlist entry");
  const address = normalizeIp(parts[0] ?? "");
  if (address === "*") {
    if (parts[1] !== undefined) throw validation("Invalid IP allowlist entry");
    return "*";
  }

  const family = isIP(address) as 0 | 4 | 6;
  if (family === 0) throw validation("Invalid IP allowlist entry");

  const prefixText = parts[1];
  if (prefixText !== undefined) {
    if (!/^\d+$/.test(prefixText)) throw validation("Invalid IP allowlist prefix");
    const prefix = Number(prefixText);
    const limit = family === 4 ? 32 : 128;
    if (prefix < 0 || prefix > limit) throw validation("Invalid IP allowlist prefix");
  }

  return prefixText === undefined ? address : `${address}/${prefixText}`;
}

function ipAllowed(ip: string | undefined, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0 || allowlist.includes("*")) return true;
  if (ip === undefined) return false;

  const normalized = normalizeIp(ip);
  const family = isIP(normalized) as 0 | 4 | 6;
  if (family === 0) return false;

  const value = ipToInteger(normalized, family);
  const totalBits = family === 4 ? 32 : 128;

  for (const entry of allowlist) {
    if (entry === "*") return true;
    const [address, prefixText] = entry.split("/");
    if (!address) continue;
    const entryFamily = isIP(address) as 0 | 4 | 6;
    if (entryFamily !== family) continue;

    const prefix = prefixText === undefined ? totalBits : Number(prefixText);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > totalBits) continue;
    const mask = ((1n << BigInt(prefix)) - 1n) << BigInt(totalBits - prefix);
    if ((value & mask) === (ipToInteger(address, entryFamily) & mask)) return true;
  }

  return false;
}

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function publicApiKey(row: ApiKeyRow) {
  const expired = row.expiresAt !== null && row.expiresAt.getTime() <= Date.now();
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: [...row.scopes],
    rateLimit: row.rateLimit,
    ipAllowlist: [...row.ipAllowlist],
    status: row.revokedAt ? "revoked" : expired ? "expired" : "active",
    lastUsedAt: isoDate(row.lastUsedAt),
    expiresAt: isoDate(row.expiresAt),
    revokedAt: isoDate(row.revokedAt),
    rotatedAt: isoDate(row.rotatedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function keyResponse(row: ApiKeyRow, secret?: string) {
  const data = { ...publicApiKey(row), keyId: row.id };
  return secret === undefined ? data : { ...data, secret };
}

async function findKey(id: string, organizationId: string): Promise<ApiKeyRow> {
  if (!UUID_PATTERN.test(id)) throw notFound("API key");
  const rows = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.organizationId, organizationId)))
    .limit(1);
  const key = rows[0];
  if (!key) throw notFound("API key");
  return key;
}

type KeyMaterial = { prefix: string; secret: string; candidate: string };

function readKeyMaterial(params: Params): KeyMaterial {
  const fullKey = firstString(params, ["key", "apiKey", "apikey", "token", "fullKey"]);
  if (fullKey !== undefined) {
    const separator = fullKey.lastIndexOf("_");
    if (separator <= 0 || separator === fullKey.length - 1) {
      throw unauthorized("Invalid API key");
    }
    const secret = fullKey.slice(separator + 1);
    if (secret.length < 16) throw unauthorized("Invalid API key");
    return { prefix: fullKey.slice(0, separator), secret, candidate: fullKey };
  }

  const prefix = firstString(params, ["prefix", "keyPrefix"]);
  const secret = firstString(params, ["secret", "keySecret"]);
  if (prefix === undefined || secret === undefined) {
    throw validation("Provide key or keyPrefix and secret");
  }
  if (secret.length < 16) throw unauthorized("Invalid API key");
  return { prefix, secret, candidate: `${prefix}_${secret}` };
}

function newKeyMaterial(): { prefix: string; secret: string; hash: string } {
  const prefix = `ffk_${randomBytes(6).toString("hex")}`;
  const secret = generateOpaqueToken(prefix);
  return { prefix, secret, hash: hashSecret(secret) };
}

export const apiKeyActions = {
  async create(ctx: Context) {
    const params = readParams(ctx);
    const tenant = await requireTenant(ctx, params.organizationId, "admin");
    const name = requiredString(params.name, "name", 120);
    const scopes = stringArray(params.scopes, "scopes", 50, 120);
    const rateLimit = integerInRange(params.rateLimit, "rateLimit", 1, 100_000, 1000);
    const ipAllowlist = stringArray(params.ipAllowlist, "ipAllowlist", 50, 100).map(
      parseAllowlistEntry,
    );
    const expiresAt = optionalFutureDate(params.expiresAt, "expiresAt");
    const material = newKeyMaterial();

    const inserted = await db
      .insert(apiKeys)
      .values({
        organizationId: tenant.organizationId,
        name,
        keyPrefix: material.prefix,
        keyHash: material.hash,
        scopes,
        rateLimit,
        ipAllowlist,
        ...(expiresAt ? { expiresAt } : {}),
      })
      .returning();

    const key = inserted[0];
    if (!key) throw new AppError("INTERNAL", "Unable to create API key", 500);

    await recordAudit(ctx, {
      action: "api-key.created",
      targetType: "api_key",
      targetId: key.id,
      organizationId: tenant.organizationId,
      metadata: {
        keyId: key.id,
        name,
        keyPrefix: material.prefix,
        scopes,
        rateLimit,
        ipAllowlist,
        ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
      },
    });

    return keyResponse(key, material.secret);
  },

  async list(ctx: Context) {
    const params = readParams(ctx);
    const tenant = await requireTenant(ctx, params.organizationId, "admin");
    const limit = integerInRange(params.limit, "limit", 1, 100, 20);
    const offset = integerInRange(params.offset, "offset", 0, 1_000_000, 0);
    const where = eq(apiKeys.organizationId, tenant.organizationId);

    const [rows, totals] = await Promise.all([
      db
        .select()
        .from(apiKeys)
        .where(where)
        .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
        .limit(limit)
        .offset(offset),
      db.select({ value: count() }).from(apiKeys).where(where),
    ]);

    return {
      items: rows.map((row) => keyResponse(row)),
      limit,
      offset,
      total: totals[0]?.value ?? 0,
    };
  },

  async get(ctx: Context) {
    const params = readParams(ctx);
    const tenant = await requireTenant(ctx, params.organizationId, "admin");
    const id = requiredString(firstString(params, ["id", "keyId"]), "id");
    return keyResponse(await findKey(id, tenant.organizationId));
  },

  async revoke(ctx: Context) {
    const params = readParams(ctx);
    const tenant = await requireTenant(ctx, params.organizationId, "admin");
    const id = requiredString(firstString(params, ["id", "keyId"]), "id");
    const key = await findKey(id, tenant.organizationId);
    if (key.revokedAt) throw conflict("API key is already revoked");

    const now = new Date();
    const updated = { ...key, revokedAt: now, updatedAt: now };
    const reason = optionalString(params.reason, "reason", 280);
    await db.update(apiKeys).set({ revokedAt: now, updatedAt: now }).where(eq(apiKeys.id, key.id));

    await recordAudit(ctx, {
      action: "api-key.revoked",
      targetType: "api_key",
      targetId: key.id,
      organizationId: tenant.organizationId,
      metadata: {
        keyId: key.id,
        name: key.name,
        keyPrefix: key.keyPrefix,
        ...(reason ? { reason } : {}),
      },
    });

    return keyResponse(updated);
  },

  async rotate(ctx: Context) {
    const params = readParams(ctx);
    const tenant = await requireTenant(ctx, params.organizationId, "admin");
    const id = requiredString(firstString(params, ["id", "keyId"]), "id");
    const key = await findKey(id, tenant.organizationId);
    if (key.revokedAt) throw conflict("Cannot rotate a revoked API key");
    if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) {
      throw conflict("Cannot rotate an expired API key");
    }

    const material = newKeyMaterial();
    const now = new Date();
    const updated = {
      ...key,
      keyPrefix: material.prefix,
      keyHash: material.hash,
      rotatedAt: now,
      updatedAt: now,
    };
    await db
      .update(apiKeys)
      .set({
        keyPrefix: material.prefix,
        keyHash: material.hash,
        rotatedAt: now,
        updatedAt: now,
      })
      .where(eq(apiKeys.id, key.id));

    await recordAudit(ctx, {
      action: "api-key.rotated",
      targetType: "api_key",
      targetId: key.id,
      organizationId: tenant.organizationId,
      metadata: {
        keyId: key.id,
        name: key.name,
        previousKeyPrefix: key.keyPrefix,
        keyPrefix: material.prefix,
        scopes: [...key.scopes],
        rateLimit: key.rateLimit,
      },
    });

    return keyResponse(updated, material.secret);
  },

  async resolve(ctx: Context) {
    assertInternalCall(ctx);
    const params = readParams(ctx);
    const material = readKeyMaterial(params);
    const hash = hashSecret(material.candidate);

    const rows = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.keyPrefix, material.prefix), eq(apiKeys.keyHash, hash)))
      .limit(1);
    const key = rows[0];
    if (!key || !constantTimeEqual(key.keyHash, hash)) throw unauthorized("Invalid API key");

    const now = new Date();
    if (key.revokedAt) throw unauthorized("API key has been revoked");
    if (key.expiresAt && key.expiresAt.getTime() <= now.getTime()) {
      throw unauthorized("API key has expired");
    }

    const ip = firstString(params, ["ip", "ipAddress", "clientIp", "requestIp"]);
    if (!ipAllowed(ip, key.ipAllowlist)) {
      if (ip === undefined) {
        throw new AppError("FORBIDDEN", "Client IP is required for this API key", 403);
      }
      throw new AppError("FORBIDDEN", "Client IP is not allowed", 403);
    }

    await db.update(apiKeys).set({ lastUsedAt: now, updatedAt: now }).where(eq(apiKeys.id, key.id));

    return {
      organizationId: key.organizationId,
      scopes: [...key.scopes],
      keyId: key.id,
      rateLimit: key.rateLimit,
    };
  },

  async consume(ctx: Context) {
    assertInternalCall(ctx);
    const params = readParams(ctx);
    const keyId = requiredString(firstString(params, ["keyId", "id", "apiKeyId"]), "keyId");
    if (!UUID_PATTERN.test(keyId)) throw notFound("API key");

    const rows = await db.select().from(apiKeys).where(eq(apiKeys.id, keyId)).limit(1);
    const key = rows[0];
    if (!key) throw notFound("API key");
    if (key.revokedAt) throw unauthorized("API key has been revoked");
    if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) {
      throw unauthorized("API key has expired");
    }

    return consumeRateLimit({ keyId: key.id, limit: key.rateLimit });
  },
};
