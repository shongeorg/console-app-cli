import { db, webhookDeliveries, webhookEndpoints } from "@finflow/database";
import type { FinFlowLogger } from "@finflow/logger";
import { hashSecret } from "@finflow/shared";
import { and, eq } from "drizzle-orm";

export type DeliveryRow = typeof webhookDeliveries.$inferSelect;

export type SignedBody = {
  id: string;
  type: string;
  eventId: string;
  eventVersion: number;
  timestamp: string;
  organizationId: string;
  data: Record<string, unknown>;
};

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

export function eventIdentity(eventType: string, payload: Record<string, unknown>): string {
  const subject = stringField(payload, [
    "eventId",
    "paymentId",
    "transactionId",
    "subscriptionId",
    "aggregateId",
    "correlationId",
  ]);
  if (subject) return `${eventType}:${subject}`;
  return `${eventType}:${hashSecret(JSON.stringify(payload))}`;
}

export function signedBodyForDelivery(delivery: DeliveryRow): SignedBody {
  return {
    id: delivery.eventId,
    type: delivery.eventType,
    eventId: delivery.eventId,
    eventVersion: delivery.eventVersion,
    timestamp: delivery.createdAt.toISOString(),
    organizationId: delivery.organizationId,
    data: delivery.payload,
  };
}

/**
 * Fan out a business event into idempotent delivery rows. There is no external
 * queue in this service: pending rows are the durable queue polled by the relay.
 */
export async function enqueueBusinessEvent(
  logger: FinFlowLogger,
  eventType: string,
  payload: Record<string, unknown>,
): Promise<{ matched: number; inserted: number; eventId: string }> {
  const organizationId = stringField(payload, ["organizationId"]);
  if (!organizationId) {
    logger.warn({ eventType }, "Skipping webhook fan-out: missing organizationId");
    return { matched: 0, inserted: 0, eventId: "" };
  }

  const eventId = eventIdentity(eventType, payload);
  const endpoints = await db
    .select({ id: webhookEndpoints.id, events: webhookEndpoints.events })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.organizationId, organizationId),
        eq(webhookEndpoints.status, "active"),
      ),
    );

  const matching = endpoints.filter((endpoint) => endpoint.events.includes(eventType));
  const eventVersion =
    typeof payload.eventVersion === "number" && Number.isInteger(payload.eventVersion)
      ? payload.eventVersion
      : 1;

  let inserted = 0;
  for (const endpoint of matching) {
    const rows = await db
      .insert(webhookDeliveries)
      .values({
        organizationId,
        endpointId: endpoint.id,
        eventType,
        eventVersion,
        eventId,
        payload: { eventType, eventId, eventVersion, data: payload },
        status: "pending",
        attempts: 0,
        nextAttemptAt: new Date(),
      })
      .onConflictDoNothing({
        target: [webhookDeliveries.endpointId, webhookDeliveries.eventId],
      })
      .returning({ id: webhookDeliveries.id });
    inserted += rows.length;
  }

  logger.info(
    { eventType, eventId, endpointsMatched: matching.length, deliveriesCreated: inserted },
    "Webhook deliveries enqueued",
  );

  return { matched: matching.length, inserted, eventId };
}

export function deliveryView(delivery: DeliveryRow) {
  return {
    id: delivery.id,
    organizationId: delivery.organizationId,
    endpointId: delivery.endpointId,
    eventType: delivery.eventType,
    eventVersion: delivery.eventVersion,
    eventId: delivery.eventId,
    status: delivery.status,
    attempts: delivery.attempts,
    nextAttemptAt: delivery.nextAttemptAt.toISOString(),
    responseStatus: delivery.responseStatus,
    responseBody: delivery.responseBody,
    lastError: delivery.lastError,
    deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
    deadLetteredAt: delivery.deadLetteredAt?.toISOString() ?? null,
    createdAt: delivery.createdAt.toISOString(),
    updatedAt: delivery.updatedAt.toISOString(),
  };
}
