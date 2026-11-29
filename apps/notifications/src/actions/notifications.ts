import { db, notifications, notificationTemplates } from "@finflow/database";
import {
  AppError,
  assertInternalCall,
  authenticate,
  authorizedOrganizationIds,
  notFound,
  organizationMemberExists,
  recordAudit,
  requireTenant,
} from "@finflow/shared";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Context } from "moleculer";
import { localEmailAdapter } from "../adapters/email.js";

type NotificationRow = typeof notifications.$inferSelect;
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

function integerInput(params: Params, key: string, fallback: number, max: number): number {
  const raw = params[key];
  if (raw === undefined) return fallback;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 0) {
    throw new AppError("VALIDATION_ERROR", `${key} must be a non-negative integer`, 400);
  }
  return Math.min(value, max);
}

function channelInput(value: unknown): "in_app" | "email" {
  if (value === undefined || value === "in_app") return "in_app";
  if (value === "email") return "email";
  throw new AppError("VALIDATION_ERROR", "channel must be in_app or email", 400);
}

function dataInput(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("VALIDATION_ERROR", "data must be an object", 400);
  }
  return value as Record<string, unknown>;
}

function templateStatusInput(value: unknown): "active" | "inactive" {
  if (value === undefined) return "active";
  if (value === "active" || value === "inactive") return value;
  throw new AppError("VALIDATION_ERROR", "status must be active or inactive", 400);
}

function view(row: NotificationRow) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    userId: row.userId,
    channel: row.channel,
    type: row.type,
    title: row.title,
    body: row.body,
    data: row.data,
    status: row.status,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findById(id: string): Promise<NotificationRow> {
  const rows = await db.select().from(notifications).where(eq(notifications.id, id)).limit(1);
  const row = rows[0];
  if (!row) throw notFound("Notification");
  return row;
}

async function validateUser(organizationId: string, userId: string | undefined): Promise<void> {
  if (!userId) return;
  if (!(await organizationMemberExists(organizationId, userId))) {
    throw new AppError("VALIDATION_ERROR", "userId is not a member of this organization", 400);
  }
}

export const notificationActions = {
  async create(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = requiredString(params, "organizationId");
    const tenant = await requireTenant(ctx, organizationId, "admin");
    const userId = optionalString(params, "userId");
    await validateUser(tenant.organizationId, userId);

    const channel = channelInput(params.channel);
    const now = new Date();
    const inserted = await db
      .insert(notifications)
      .values({
        organizationId: tenant.organizationId,
        userId: userId ?? null,
        channel,
        type: requiredString(params, "type"),
        title: requiredString(params, "title"),
        body: requiredString(params, "body"),
        data: dataInput(params.data),
        status: channel === "email" ? "pending" : "sent",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new AppError("INTERNAL", "Unable to create notification", 500);

    await ctx.broker.emit("notification.created", {
      eventId: row.id,
      notificationId: row.id,
      organizationId: row.organizationId,
      userId: row.userId,
      type: row.type,
      title: row.title,
      createdAt: row.createdAt.toISOString(),
      correlationId:
        (ctx.meta as Record<string, unknown>).correlationId ??
        (ctx.meta as Record<string, unknown>).requestId ??
        row.id,
    });

    return {
      ...view(row),
      ...(channel === "email"
        ? { note: "Email not sent by create; use notifications.send for delivery." }
        : {}),
    };
  },

  async list(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = optionalString(params, "organizationId");
    const userId = optionalString(params, "userId");
    const limit = integerInput(params, "limit", 20, 100);
    const offset = integerInput(params, "offset", 0, 100_000);
    const unreadOnly = params.unreadOnly === true || params.unreadOnly === "true";

    let organizationIds: string[];
    if (organizationId) {
      const tenant = await requireTenant(ctx, organizationId);
      organizationIds = [tenant.organizationId];
    } else {
      organizationIds = await authorizedOrganizationIds(ctx);
    }
    if (organizationIds.length === 0) return { items: [], limit, offset, organizationIds };

    const conditions = [inArray(notifications.organizationId, organizationIds)];
    if (userId) conditions.push(eq(notifications.userId, userId));
    if (unreadOnly) conditions.push(isNull(notifications.readAt));

    const rows = await db
      .select()
      .from(notifications)
      .where(and(...conditions))
      .orderBy(desc(notifications.createdAt))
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

  async markRead(ctx: Context) {
    const params = ctx.params as Params;
    const row = await findById(requiredString(params, "id"));
    await requireTenant(ctx, row.organizationId);
    const now = new Date();
    const updated = await db
      .update(notifications)
      .set({ readAt: now, status: "read", updatedAt: now })
      .where(eq(notifications.id, row.id))
      .returning();
    const result = updated[0];
    if (!result) throw notFound("Notification");
    return view(result);
  },

  async markAllRead(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = requiredString(params, "organizationId");
    const tenant = await requireTenant(ctx, organizationId);
    const userId = optionalString(params, "userId");
    const now = new Date();

    const conditions = [
      eq(notifications.organizationId, tenant.organizationId),
      isNull(notifications.readAt),
    ];
    if (userId) conditions.push(eq(notifications.userId, userId));

    const updated = await db
      .update(notifications)
      .set({ readAt: now, status: "read", updatedAt: now })
      .where(and(...conditions))
      .returning({ id: notifications.id });

    return {
      updated: updated.length,
      organizationId: tenant.organizationId,
      userId: userId ?? null,
    };
  },

  async listTemplates(ctx: Context) {
    await authenticate(ctx);
    const rows = await db
      .select()
      .from(notificationTemplates)
      .orderBy(desc(notificationTemplates.code));
    return {
      items: rows.map((row) => ({
        id: row.id,
        code: row.code,
        channel: row.channel,
        subject: row.subject,
        body: row.body,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  },

  async upsertTemplate(ctx: Context) {
    const params = ctx.params as Params;
    const organizationId = requiredString(params, "organizationId");
    const tenant = await requireTenant(ctx, organizationId, "admin");
    const code = requiredString(params, "code");
    const channel = channelInput(params.channel);
    const subject = requiredString(params, "subject");
    const body = requiredString(params, "body");
    const status = templateStatusInput(params.status);
    const now = new Date();

    const rows = await db
      .insert(notificationTemplates)
      .values({ code, channel, subject, body, status, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: notificationTemplates.code,
        set: { channel, subject, body, status, updatedAt: now },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new AppError("INTERNAL", "Unable to upsert template", 500);

    await recordAudit(ctx, {
      action: "notification.template.upserted",
      targetType: "notification_template",
      targetId: row.id,
      organizationId: tenant.organizationId,
      metadata: { code, channel, status },
    });

    return {
      id: row.id,
      code: row.code,
      channel: row.channel,
      subject: row.subject,
      body: row.body,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  },

  async send(ctx: Context) {
    assertInternalCall(ctx);
    const params = ctx.params as Params;
    const organizationId = requiredString(params, "organizationId");
    const userId = optionalString(params, "userId");
    await validateUser(organizationId, userId);

    const channel = channelInput(params.channel ?? "in_app");
    const data = dataInput(params.data);
    const now = new Date();
    let delivery: Awaited<ReturnType<typeof localEmailAdapter.send>> | undefined;
    const recipient = optionalString(params, "email");

    if (channel === "email") {
      if (!recipient) {
        throw new AppError("VALIDATION_ERROR", "email is required for the email channel", 400);
      }
      delivery = await localEmailAdapter.send({
        to: recipient,
        subject: requiredString(params, "title"),
        body: requiredString(params, "body"),
      });
    }

    const inserted = await db
      .insert(notifications)
      .values({
        organizationId,
        userId: userId ?? null,
        channel,
        type: requiredString(params, "type"),
        title: requiredString(params, "title"),
        body: requiredString(params, "body"),
        data: { ...data, ...(delivery ? { deliveryId: delivery.messageId } : {}) },
        status: delivery?.status ?? "sent",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new AppError("INTERNAL", "Unable to send notification", 500);

    return {
      ...view(row),
      delivery: delivery
        ? {
            status: delivery.status,
            mode: delivery.mode,
            externalProvider: delivery.externalProvider,
            from: delivery.from,
            messageId: delivery.messageId,
            deliveredAt: delivery.deliveredAt,
          }
        : null,
      note: delivery
        ? "Email was written to the structured log only; no external email provider was contacted."
        : "In-app notification stored.",
    };
  },
};
