import { auditLogs, db } from "@finflow/database";
import {
  AppError,
  assertInternalCall,
  authorizedOrganizationIds,
  notFound,
  requireTenant,
} from "@finflow/shared";
import { and, count, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { Context } from "moleculer";

type Params = Record<string, unknown>;
type AuditLogRow = typeof auditLogs.$inferSelect;

const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const SENSITIVE_KEY =
  /(password|passwd|secret|token|credential|authorization|cookie|api[_-]?key|private[_-]?key|mfa|otp|passphrase|signature)/i;
const SENSITIVE_VALUE = /(bearer\s+\S+|ffk_[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{10,})/i;
const UNSAFE_KEY = new Set(["__proto__", "constructor", "prototype"]);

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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

function uuidOrThrow(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (!UUID_PATTERN.test(value)) throw validation(`${field} must be a UUID`);
  return value;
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

function optionalDate(value: unknown, field: string): Date | undefined {
  if (value === undefined || value === null) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw validation(`${field} must be a valid date`);
  return date;
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (typeof value === "string") {
    if (SENSITIVE_VALUE.test(value)) return "[REDACTED]";
    return value.length > 1000 ? `${value.slice(0, 1000)}…` : value;
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (isRecord(value)) {
    const result: Record<string, unknown> = {};
    let count = 0;
    for (const [key, item] of Object.entries(value)) {
      if (UNSAFE_KEY.has(key)) continue;
      if (count >= 50) {
        result.__truncated__ = true;
        break;
      }
      count += 1;
      result[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : sanitizeValue(item, depth + 1);
    }
    return result;
  }
  return undefined;
}

function sanitizeMetadata(value: unknown): Record<string, unknown> {
  const sanitized = sanitizeValue(isRecord(value) ? value : {}, 0);
  return isRecord(sanitized) ? sanitized : {};
}

function serializeAuditLog(row: AuditLogRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    actorId: row.actorId,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    metadata: sanitizeMetadata(row.metadata),
    traceId: row.traceId,
    requestId: row.requestId,
    createdAt: row.createdAt.toISOString(),
  };
}

function parseAuditId(value: unknown): number {
  const raw = requiredString(value, "id", 30);
  if (!/^\d+$/.test(raw)) throw notFound("Audit log");
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw notFound("Audit log");
  return id;
}

async function tenantIdsForRead(ctx: Context, params: Params): Promise<string[]> {
  const organizationId = optionalString(params.organizationId, "organizationId");
  if (organizationId !== undefined) {
    return [(await requireTenant(ctx, organizationId, "admin")).organizationId];
  }
  return authorizedOrganizationIds(ctx, "admin");
}

export const auditActions = {
  async append(ctx: Context) {
    assertInternalCall(ctx);
    const params = readParams(ctx);
    const tenantId = uuidOrThrow(
      optionalString(params.tenantId ?? params.organizationId, "tenantId"),
      "tenantId",
    );
    const actorId = uuidOrThrow(optionalString(params.actorId, "actorId"), "actorId");
    const action = requiredString(params.action, "action", 120);
    const targetType = requiredString(params.targetType, "targetType", 120);
    const targetId = requiredString(params.targetId, "targetId", 255);
    const traceId = optionalString(params.traceId, "traceId", 200);
    const requestId = optionalString(params.requestId, "requestId", 200);
    const metadata = sanitizeMetadata(params.metadata ?? {});

    const inserted = await db
      .insert(auditLogs)
      .values({
        action,
        targetType,
        targetId,
        metadata,
        ...(tenantId ? { tenantId } : {}),
        ...(actorId ? { actorId } : {}),
        ...(traceId ? { traceId } : {}),
        ...(requestId ? { requestId } : {}),
      })
      .returning();

    const log = inserted[0];
    if (!log) throw new AppError("INTERNAL", "Unable to append audit log", 500);
    return serializeAuditLog(log);
  },

  async list(ctx: Context) {
    const params = readParams(ctx);
    const tenantIds = await tenantIdsForRead(ctx, params);
    const limit = integerInRange(params.limit, "limit", 1, 100, 20);
    const offset = integerInRange(params.offset, "offset", 0, 1_000_000, 0);

    if (tenantIds.length === 0) {
      return { items: [], limit, offset, total: 0 };
    }

    const action = optionalString(params.action, "action", 120);
    const actorId = optionalString(params.actorId, "actorId");
    const targetType = optionalString(params.targetType, "targetType", 120);
    const from = optionalDate(params.from, "from");
    const to = optionalDate(params.to, "to");
    if (from && to && from.getTime() > to.getTime()) {
      throw validation("from must not be after to");
    }

    const filters = [inArray(auditLogs.tenantId, tenantIds)];
    if (action !== undefined) filters.push(eq(auditLogs.action, action));
    if (actorId !== undefined) filters.push(eq(auditLogs.actorId, actorId));
    if (targetType !== undefined) filters.push(eq(auditLogs.targetType, targetType));
    if (from !== undefined) filters.push(gte(auditLogs.createdAt, from));
    if (to !== undefined) filters.push(lte(auditLogs.createdAt, to));
    const where = and(...filters);

    const [rows, totals] = await Promise.all([
      db
        .select()
        .from(auditLogs)
        .where(where)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(limit)
        .offset(offset),
      db.select({ value: count() }).from(auditLogs).where(where),
    ]);

    return {
      items: rows.map(serializeAuditLog),
      limit,
      offset,
      total: totals[0]?.value ?? 0,
    };
  },

  async get(ctx: Context) {
    const params = readParams(ctx);
    const id = parseAuditId(params.id ?? params.auditId);
    const tenantIds = await tenantIdsForRead(ctx, params);
    if (tenantIds.length === 0) throw notFound("Audit log");

    const rows = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.id, id), inArray(auditLogs.tenantId, tenantIds)))
      .limit(1);
    const log = rows[0];
    if (!log) throw notFound("Audit log");
    return serializeAuditLog(log);
  },
};
