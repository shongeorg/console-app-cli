import { db, notifications, notificationTemplates } from "@finflow/database";
import { createLogger } from "@finflow/logger";
import { hashSecret } from "@finflow/shared";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "moleculer";
import { localEmailAdapter } from "../adapters/email.js";
import { renderTemplate, resolveTemplate, safeVariables } from "../templates.js";

const logger = createLogger("notifications");

function stringField(
  payload: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function eventIdentity(eventType: string, payload: Record<string, unknown>): string {
  const subject = stringField(payload, [
    "eventId",
    "paymentId",
    "transactionId",
    "subscriptionId",
    "aggregateId",
    "correlationId",
  ]);
  return subject
    ? `${eventType}:${subject}`
    : `${eventType}:${hashSecret(JSON.stringify(payload))}`;
}

async function processEvent(
  ctx: Context<Record<string, unknown>>,
  eventType: string,
): Promise<void> {
  const payload = ctx.params ?? {};
  const organizationId = stringField(payload, ["organizationId"]);
  if (!organizationId) {
    logger.warn({ eventType }, "Skipping notification: missing organizationId");
    return;
  }

  const eventId = eventIdentity(eventType, payload);
  const existing = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.organizationId, organizationId),
        eq(notifications.type, eventType),
        sql`${notifications.data}->>'eventId' = ${eventId}`,
      ),
    )
    .limit(1);
  if (existing.length > 0) {
    logger.info({ eventType, eventId }, "Notification already exists for event");
    return;
  }

  const templates = await db
    .select()
    .from(notificationTemplates)
    .where(eq(notificationTemplates.status, "active"));
  const inApp = resolveTemplate(eventType, "in_app", templates);
  if (!inApp) {
    logger.warn({ eventType }, "No in-app notification template available");
    return;
  }

  const variables = safeVariables(payload);
  const userId = stringField(payload, ["userId", "ownerId"]) ?? null;
  const data = { eventType, eventId, source: "business_event" };
  const now = new Date();

  const inserted = await db
    .insert(notifications)
    .values({
      organizationId,
      userId,
      channel: "in_app",
      type: eventType,
      title: renderTemplate(inApp.subject, variables),
      body: renderTemplate(inApp.body, variables),
      data,
      status: "sent",
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: notifications.id });

  const recipient = stringField(payload, ["email", "userEmail", "recipientEmail"]);
  const emailTemplate = recipient ? resolveTemplate(eventType, "email", templates) : undefined;
  if (recipient && emailTemplate) {
    const delivery = await localEmailAdapter.send({
      to: recipient,
      subject: renderTemplate(emailTemplate.subject, variables),
      body: renderTemplate(emailTemplate.body, variables),
      notificationId: inserted[0]?.id,
    });
    await db.insert(notifications).values({
      organizationId,
      userId,
      channel: "email",
      type: eventType,
      title: renderTemplate(emailTemplate.subject, variables),
      body: renderTemplate(emailTemplate.body, variables),
      data: { ...data, deliveryId: delivery.messageId, deliveryStatus: delivery.status },
      status: delivery.status,
      createdAt: now,
      updatedAt: now,
    });
  }

  logger.info(
    {
      eventType,
      eventId,
      organizationId,
      notificationId: inserted[0]?.id,
      emailLogged: Boolean(emailTemplate && recipient),
    },
    "Notification created from business event",
  );
}

async function handle(ctx: Context<Record<string, unknown>>, eventType: string): Promise<void> {
  try {
    await processEvent(ctx, eventType);
  } catch (error) {
    logger.error({ err: error, eventType }, "Unable to create notification from business event");
  }
}

/** Business events re-emitted by the outbox relay. */
export const notificationBusinessEvents = {
  async "payment.created"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "payment.created");
  },
  async "transaction.created"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "transaction.created");
  },
  async "ledger.entry.created"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "ledger.entry.created");
  },
  async "subscription.changed"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "subscription.changed");
  },
};
