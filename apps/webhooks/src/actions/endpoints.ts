import { db, webhookDeliveries, webhookEndpoints } from "@finflow/database";
import {
  AppError,
  authorizedOrganizationIds,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  notFound,
  recordAudit,
  requireTenant,
} from "@finflow/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Context } from "moleculer";
import { type DeliveryRow, deliveryView } from "../delivery.js";
import { isSupportedWebhookEvent, supportedWebhookEvents } from "../events/supported.js";
import { signAndPost } from "../relay.js";

type EndpointRow = typeof webhookEndpoints.$inferSelect;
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
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError("VALIDATION_ERROR", `${key} must be a non-empty string`, 400);
  }
  return value.trim();
}

function numberInput(params: Params, key: string, fallback: number, max: number): number {
  const raw = params[key];
  if (raw === undefined) return fallback;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 0) {
    throw new AppError("VALIDATION_ERROR", `${key} must be a non-negative integer`, 400);
  }
  return Math.min(value, max);
}

function validateUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError("VALIDATION_ERROR", "url must be a valid absolute URL", 400);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError("VALIDATION_ERROR", "url must use http or https", 400);
  }
  return url.toString();
}

/** Audit-safe URL: drops credentials, query strings and fragments. */
function safeUrl(value: string): string {
  const url = new URL(value);
  return `${url.protocol}//${url.host}${url.pathname}`;
}

function eventsInput(value: unknown): string[] {
  if (value === undefined || value === null) return [...supportedWebhookEvents];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new AppError("VALIDATION_ERROR", "events must be an array of strings", 400);
  }
  const events = value as string[];
  for (const event of events) {
    if (!isSupportedWebhookEvent(event)) {
      throw new AppError("VALIDATION_ERROR", `Unsupported webhook event: ${event}`, 400, {
        supported: supportedWebhookEvents,
      });
    }
  }
  return [...new Set(events)];
}

function statusInput(value: unknown): "active" | "paused" {
  if (value === undefined) return "active";
  if (value === "active" || value === "paused") return value;
  throw new AppError("VALIDATION_ERROR", "status must be active or paused", 400);
}

function endpointView(row: EndpointRow) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    url: safeUrl(row.url),
    events: row.events,
    status: row.status,
    signature: "HMAC-SHA256",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findEndpoint(id: string): Promise<EndpointRow> {
  const rows = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)).limit(1);
  const row = rows[0];
  if (!row) throw notFound("Webhook endpoint");
  return row;
}

async function findDelivery(id: string): Promise<DeliveryRow> {
  const rows = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) throw notFound("Webhook delivery");
  return row;
}

export const endpointActions = {
  async createEndpoint(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = requiredString(params, "organizationId");
    const tenant = await requireTenant(ctx, organizationId, "admin");
    const url = validateUrl(requiredString(params, "url"));
    const events = eventsInput(params.events);
    const secret = generateOpaqueToken("whsec");
    const now = new Date();

    const inserted = await db
      .insert(webhookEndpoints)
      .values({
        organizationId: tenant.organizationId,
        url,
        events,
        secretEncrypted: encryptSecret(secret),
        status: "active",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new AppError("INTERNAL", "Unable to create webhook endpoint", 500);

    await recordAudit(ctx, {
      action: "webhook.endpoint.created",
      targetType: "webhook_endpoint",
      targetId: row.id,
      organizationId: row.organizationId,
      metadata: { url: safeUrl(url), events },
    });

    return {
      ...endpointView(row),
      secret,
      secretNote:
        "Store this signing secret now; it is encrypted at rest and never returned again.",
    };
  },

  async listEndpoints(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = optionalString(params, "organizationId");
    const limit = numberInput(params, "limit", 20, 100);
    const offset = numberInput(params, "offset", 0, 100_000);

    let organizationIds: string[];
    if (organizationId) {
      const tenant = await requireTenant(ctx, organizationId);
      organizationIds = [tenant.organizationId];
    } else {
      organizationIds = await authorizedOrganizationIds(ctx);
    }
    if (organizationIds.length === 0) return { items: [], limit, offset, organizationIds };

    const rows = await db
      .select()
      .from(webhookEndpoints)
      .where(inArray(webhookEndpoints.organizationId, organizationIds))
      .orderBy(desc(webhookEndpoints.createdAt))
      .limit(limit)
      .offset(offset);

    return { items: rows.map(endpointView), limit, offset, organizationIds };
  },

  async updateEndpoint(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findEndpoint(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, row.organizationId, "admin");

    const url = params.url === undefined ? row.url : validateUrl(requiredString(params, "url"));
    const events = params.events === undefined ? row.events : eventsInput(params.events);
    const status = params.status === undefined ? row.status : statusInput(params.status);
    const rotateSecret = params.rotateSecret === true;
    const secret = rotateSecret ? generateOpaqueToken("whsec") : undefined;

    const updated = await db
      .update(webhookEndpoints)
      .set({
        url,
        events,
        status,
        ...(secret ? { secretEncrypted: encryptSecret(secret) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(webhookEndpoints.id, row.id))
      .returning();
    const result = updated[0];
    if (!result) throw notFound("Webhook endpoint");

    await recordAudit(ctx, {
      action: "webhook.endpoint.updated",
      targetType: "webhook_endpoint",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: { url: safeUrl(url), events, status, secretRotated: rotateSecret },
    });

    return {
      ...endpointView(result),
      ...(secret
        ? { secret, secretNote: "New signing secret; the previous secret is no longer valid." }
        : {}),
    };
  },

  async deleteEndpoint(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findEndpoint(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, row.organizationId, "admin");

    await db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, row.id));

    await recordAudit(ctx, {
      action: "webhook.endpoint.deleted",
      targetType: "webhook_endpoint",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: { url: safeUrl(row.url), events: row.events },
    });

    return { deleted: true, id: row.id };
  },

  async listDeliveries(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = optionalString(params, "organizationId");
    const endpointId = optionalString(params, "endpointId");
    const status = optionalString(params, "status");
    const limit = numberInput(params, "limit", 20, 100);
    const offset = numberInput(params, "offset", 0, 100_000);

    let organizationIds: string[];
    if (organizationId) {
      const tenant = await requireTenant(ctx, organizationId);
      organizationIds = [tenant.organizationId];
    } else {
      organizationIds = await authorizedOrganizationIds(ctx);
    }
    if (organizationIds.length === 0) return { items: [], limit, offset, organizationIds };

    const conditions = [inArray(webhookDeliveries.organizationId, organizationIds)];
    if (endpointId) conditions.push(eq(webhookDeliveries.endpointId, endpointId));
    if (status) conditions.push(eq(webhookDeliveries.status, status));

    const rows = await db
      .select()
      .from(webhookDeliveries)
      .where(and(...conditions))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(limit)
      .offset(offset);

    return { items: rows.map(deliveryView), limit, offset, organizationIds };
  },

  async retryDelivery(ctx: Context) {
    const params = ctx.params as Params;
    const delivery = await findDelivery(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, delivery.organizationId, "admin");

    const updated = await db
      .update(webhookDeliveries)
      .set({
        status: "pending",
        attempts: 0,
        nextAttemptAt: new Date(),
        responseStatus: null,
        responseBody: null,
        lastError: null,
        deadLetteredAt: null,
        deliveredAt: null,
        updatedAt: new Date(),
      })
      .where(eq(webhookDeliveries.id, delivery.id))
      .returning();
    const row = updated[0];
    if (!row) throw notFound("Webhook delivery");

    await recordAudit(ctx, {
      action: "webhook.delivery.retried",
      targetType: "webhook_delivery",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: { eventType: row.eventType, eventId: row.eventId },
    });

    return deliveryView(row);
  },

  async testEndpoint(ctx: Context) {
    const params = ctx.params as Params;
    const endpoint = await findEndpoint(requiredString(params, "id"));
    const tenant = await requireTenant(ctx, endpoint.organizationId, "admin");
    const secret = decryptSecret(endpoint.secretEncrypted);
    const eventId = generateOpaqueToken("ping");
    const result = await signAndPost(endpoint.url, secret, {
      id: eventId,
      type: "webhook.test",
      eventId,
      eventVersion: 1,
      timestamp: new Date().toISOString(),
      organizationId: endpoint.organizationId,
      data: { note: "Signed test ping from FinFlow; no business data included." },
    });

    await recordAudit(ctx, {
      action: "webhook.endpoint.tested",
      targetType: "webhook_endpoint",
      targetId: endpoint.id,
      organizationId: tenant.organizationId,
      metadata: { eventId, delivered: result.ok, responseStatus: result.status },
    });

    return {
      mode: "signed_ping",
      delivered: result.ok,
      eventId,
      responseStatus: result.status,
      responseBody: result.responseBody,
      error: result.error ?? null,
      note: "The ping is signed with the endpoint secret; no delivery row is created.",
    };
  },
};
