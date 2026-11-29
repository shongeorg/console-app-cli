import { db, integrations } from "@finflow/database";
import {
  AppError,
  assertInternalCall,
  authorizedOrganizationIds,
  conflict,
  decryptSecret,
  encryptSecret,
  notFound,
  recordAudit,
  requireTenant,
} from "@finflow/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Context } from "moleculer";
import { type ProviderCredentials, providerRegistry } from "../adapters/provider.js";

type IntegrationRow = typeof integrations.$inferSelect;

type Params = Record<string, unknown>;

function requiredString(params: Params, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError("VALIDATION_ERROR", `${key} is required`, 400);
  }
  return value.trim();
}

function optionalString(params: Params, key: string): string | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new AppError("VALIDATION_ERROR", `${key} must be a string`, 400);
  }
  return value.trim();
}

function credentialsInput(value: unknown): ProviderCredentials {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AppError("VALIDATION_ERROR", "credentials must be an object", 400);
  }
  return value as ProviderCredentials;
}

function scopesInput(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new AppError("VALIDATION_ERROR", "scopes must be an array of strings", 400);
  }
  return value as string[];
}

function decryptCredentials(row: IntegrationRow): ProviderCredentials {
  if (!row.credentialsEncrypted) return {};
  try {
    return credentialsInput(JSON.parse(decryptSecret(row.credentialsEncrypted)) as unknown);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("INTERNAL", "Unable to decode integration credentials", 500);
  }
}

function view(row: IntegrationRow) {
  const provider = providerRegistry.find(row.provider);
  const mode = provider?.mode ?? "unknown";
  return {
    id: row.id,
    organizationId: row.organizationId,
    provider: row.provider,
    status: row.status,
    mode,
    credentialsVersion: row.credentialsVersion,
    scopes: row.scopes,
    lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
    lastError: row.lastError,
    sandbox: mode === "sandbox",
    realMoneyMovement: mode === "live",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findById(id: string): Promise<IntegrationRow> {
  const rows = await db.select().from(integrations).where(eq(integrations.id, id)).limit(1);
  const row = rows[0];
  if (!row) throw notFound("Integration");
  return row;
}

async function limitValue(
  params: Params,
  key: string,
  fallback: number,
  max: number,
): Promise<number> {
  const raw = params[key];
  if (raw === undefined) return fallback;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 0) {
    throw new AppError("VALIDATION_ERROR", `${key} must be a non-negative integer`, 400);
  }
  return Math.min(value, max);
}

export const integrationActions = {
  async create(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = requiredString(params, "organizationId");
    const providerId = requiredString(params, "provider");
    const tenant = await requireTenant(ctx, organizationId, "admin");

    const provider = providerRegistry.get(providerId);
    const credentials = credentialsInput(params.credentials ?? {});
    const scopes = scopesInput(params.scopes);
    const encrypted = encryptSecret(JSON.stringify(credentials));
    const now = new Date();

    const inserted = await db
      .insert(integrations)
      .values({
        organizationId: tenant.organizationId,
        provider: provider.id,
        status: "configured",
        credentialsEncrypted: encrypted,
        credentialsVersion: 1,
        scopes,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [integrations.organizationId, integrations.provider],
      })
      .returning();

    const row = inserted[0];
    if (!row) {
      throw conflict("Integration already exists for this organization and provider");
    }

    await recordAudit(ctx, {
      action: "integration.created",
      targetType: "integration",
      targetId: row.id,
      organizationId: row.organizationId,
      metadata: { provider: provider.id, mode: provider.mode, label: provider.label },
    });

    return view(row);
  },

  async list(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = optionalString(params, "organizationId");
    const limit = await limitValue(params, "limit", 20, 100);
    const offset = await limitValue(params, "offset", 0, 100_000);

    const organizationIds = organizationId
      ? [(await requireTenant(ctx, organizationId)).organizationId]
      : await authorizedOrganizationIds(ctx);

    if (organizationIds.length === 0) {
      return { items: [], limit, offset, organizationIds };
    }

    const rows = await db
      .select()
      .from(integrations)
      .where(inArray(integrations.organizationId, organizationIds))
      .orderBy(desc(integrations.createdAt))
      .limit(limit)
      .offset(offset);

    return { items: rows.map(view), limit, offset, organizationIds };
  },

  async get(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findById(requiredString(params, "id"));
    await requireTenant(ctx, row.organizationId);
    return view(row);
  },

  async updateCredentials(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findById(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, row.organizationId, "admin");
    const provider = providerRegistry.get(row.provider);
    const credentials = credentialsInput(params.credentials);
    const scopes = params.scopes === undefined ? row.scopes : scopesInput(params.scopes);
    const nextVersion = row.credentialsVersion + 1;
    const now = new Date();

    const updated = await db
      .update(integrations)
      .set({
        credentialsEncrypted: encryptSecret(JSON.stringify(credentials)),
        credentialsVersion: sql`${integrations.credentialsVersion} + 1`,
        scopes,
        status: "configured",
        lastError: null,
        updatedAt: now,
      })
      .where(eq(integrations.id, row.id))
      .returning();

    const result = updated[0];
    if (!result) throw notFound("Integration");

    await recordAudit(ctx, {
      action: "integration.credentials.updated",
      targetType: "integration",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: {
        provider: provider.id,
        credentialsVersion: nextVersion,
        scopesChanged: params.scopes !== undefined,
      },
    });

    return view(result);
  },

  async testConnection(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findById(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, row.organizationId, "admin");
    const provider = providerRegistry.get(row.provider);
    const health = await provider.checkHealth(decryptCredentials(row));
    const checkedAt = new Date();

    await db
      .update(integrations)
      .set({
        status: health.ok ? "configured" : "error",
        lastError: health.ok ? null : health.detail.slice(0, 1000),
        updatedAt: checkedAt,
      })
      .where(eq(integrations.id, row.id));

    await recordAudit(ctx, {
      action: "integration.tested",
      targetType: "integration",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: { provider: provider.id, mode: health.mode, ok: health.ok },
    });

    return {
      integrationId: row.id,
      provider: provider.id,
      checkedAt: checkedAt.toISOString(),
      ...health,
      note:
        health.mode === "sandbox"
          ? "Sandbox adapter: health is local only, no external provider was contacted."
          : "Adapter health check completed.",
    };
  },

  async sync(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findById(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, row.organizationId, "admin");
    const provider = providerRegistry.get(row.provider);
    const health = await provider.checkHealth(decryptCredentials(row));
    const lastSyncAt = new Date();

    await db
      .update(integrations)
      .set({
        lastSyncAt,
        status: health.ok ? "configured" : "error",
        lastError: health.ok ? null : health.detail.slice(0, 1000),
        updatedAt: lastSyncAt,
      })
      .where(eq(integrations.id, row.id));

    await recordAudit(ctx, {
      action: "integration.synced",
      targetType: "integration",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: { provider: provider.id, mode: provider.mode, synced: false },
    });

    return {
      integrationId: row.id,
      provider: provider.id,
      mode: provider.mode,
      synced: false,
      externalCallMade: false,
      reason:
        provider.mode === "sandbox"
          ? "Sandbox adapter: no external system and no real money to synchronize."
          : "Adapter does not expose remote synchronization; only health was checked.",
      health,
      lastSyncAt: lastSyncAt.toISOString(),
    };
  },

  async remove(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findById(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, row.organizationId, "admin");

    await db.delete(integrations).where(and(eq(integrations.id, row.id)));

    await recordAudit(ctx, {
      action: "integration.deleted",
      targetType: "integration",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: { provider: row.provider },
    });

    return { deleted: true, id: row.id };
  },

  async getProvider(ctx: Context) {
    assertInternalCall(ctx);
    const params = ctx.params as Params;
    const organizationId = requiredString(params, "organizationId");
    const providerId = requiredString(params, "provider");
    const provider = providerRegistry.get(providerId);

    const rows = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.organizationId, organizationId),
          eq(integrations.provider, provider.id),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) throw notFound("Integration");

    return {
      provider: provider.id,
      mode: provider.mode,
      label: provider.label,
      status: row.status,
      credentials: decryptCredentials(row),
      credentialsVersion: row.credentialsVersion,
      scopes: row.scopes,
      realMoneyMovement: provider.mode === "live",
      sandbox: provider.mode === "sandbox",
    };
  },
};
