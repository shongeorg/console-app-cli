import { env } from "@finflow/config";
import { db, webhookDeliveries, webhookEndpoints } from "@finflow/database";
import type { FinFlowLogger } from "@finflow/logger";
import { decryptSecret, signWebhookPayload } from "@finflow/shared";
import { and, asc, eq, lte } from "drizzle-orm";
import { type DeliveryRow, type SignedBody, signedBodyForDelivery } from "./delivery.js";

const relayBatchSize = 20;

export type SendResult = {
  ok: boolean;
  status: number | null;
  responseBody: string | null;
  error?: string;
};

function truncate(value: string, max = 500): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > max ? `${normalized.slice(0, max)}…` : normalized;
}

function errorMessage(error: unknown): string {
  return truncate(error instanceof Error ? error.message : String(error));
}

/** Signs and POSTs a signed envelope. The secret is never logged or returned. */
export async function signAndPost(
  url: string,
  secret: string,
  body: SignedBody,
): Promise<SendResult> {
  const serialized = JSON.stringify(body);
  const signature = signWebhookPayload(secret, serialized);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-finflow-signature": signature,
        "x-finflow-event": body.type,
        "x-finflow-event-id": body.eventId,
        "x-finflow-timestamp": body.timestamp,
      },
      body: serialized,
      signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS),
    });
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      responseBody: text.length > 0 ? truncate(text) : null,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      responseBody: null,
      error: errorMessage(error),
    };
  }
}

function nextAttemptDelay(attempt: number): number {
  const exponent = Math.max(0, attempt - 1);
  return Math.min(60_000, env.WEBHOOK_POLL_INTERVAL_MS * 2 ** exponent);
}

async function markDelivered(delivery: DeliveryRow, result: SendResult): Promise<void> {
  const now = new Date();
  await db
    .update(webhookDeliveries)
    .set({
      status: "delivered",
      attempts: delivery.attempts + 1,
      nextAttemptAt: now,
      responseStatus: result.status,
      responseBody: result.responseBody,
      lastError: null,
      deliveredAt: now,
      deadLetteredAt: null,
      updatedAt: now,
    })
    .where(eq(webhookDeliveries.id, delivery.id));
}

async function markFailure(
  delivery: DeliveryRow,
  reason: string,
  result?: SendResult,
): Promise<void> {
  const attempt = delivery.attempts + 1;
  const deadLetter = attempt >= env.WEBHOOK_MAX_ATTEMPTS;
  const now = new Date();
  await db
    .update(webhookDeliveries)
    .set({
      status: deadLetter ? "dead_letter" : "pending",
      attempts: attempt,
      nextAttemptAt: new Date(now.getTime() + nextAttemptDelay(attempt)),
      responseStatus: result?.status ?? null,
      responseBody: result?.responseBody ?? null,
      lastError: truncate(reason),
      deadLetteredAt: deadLetter ? now : null,
      updatedAt: now,
    })
    .where(eq(webhookDeliveries.id, delivery.id));
}

async function deliverOne(delivery: DeliveryRow, logger: FinFlowLogger): Promise<void> {
  const endpoints = await db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.id, delivery.endpointId))
    .limit(1);
  const endpoint = endpoints[0];
  if (endpoint?.status !== "active") {
    await markFailure(delivery, "Endpoint is missing or no longer active");
    return;
  }

  let secret: string;
  try {
    secret = decryptSecret(endpoint.secretEncrypted);
  } catch {
    await markFailure(delivery, "Unable to decrypt endpoint signing secret");
    return;
  }

  const attempt = delivery.attempts + 1;
  const result = await signAndPost(endpoint.url, secret, signedBodyForDelivery(delivery));
  if (result.ok) {
    await markDelivered(delivery, result);
    logger.info(
      {
        deliveryId: delivery.id,
        endpointId: delivery.endpointId,
        eventType: delivery.eventType,
        attempt,
        responseStatus: result.status,
      },
      "Webhook delivered",
    );
    return;
  }

  const reason =
    result.error ?? `Endpoint responded with HTTP ${String(result.status ?? "unknown")}`;
  await markFailure(delivery, reason, result);
  logger.warn(
    {
      deliveryId: delivery.id,
      endpointId: delivery.endpointId,
      eventType: delivery.eventType,
      attempt,
      responseStatus: result.status,
      deadLettered: attempt >= env.WEBHOOK_MAX_ATTEMPTS,
    },
    "Webhook delivery attempt failed",
  );
}

let relayTimer: NodeJS.Timeout | undefined;
let relaying = false;

export async function relayPending(logger: FinFlowLogger): Promise<void> {
  if (relaying) return;
  relaying = true;
  try {
    const rows = await db
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.status, "pending"),
          lte(webhookDeliveries.nextAttemptAt, new Date()),
        ),
      )
      .orderBy(asc(webhookDeliveries.nextAttemptAt), asc(webhookDeliveries.createdAt))
      .limit(relayBatchSize);

    for (const delivery of rows) {
      try {
        await deliverOne(delivery, logger);
      } catch (error) {
        logger.error(
          { err: error, deliveryId: delivery.id, eventType: delivery.eventType },
          "Unexpected webhook delivery error",
        );
        try {
          await markFailure(delivery, errorMessage(error));
        } catch (failureError) {
          logger.error(
            { err: failureError, deliveryId: delivery.id },
            "Unable to record webhook failure",
          );
        }
      }
    }
  } catch (error) {
    logger.error({ err: error }, "Webhook relay poll failed");
  } finally {
    relaying = false;
  }
}

export function startRelay(logger: FinFlowLogger): void {
  if (relayTimer) return;
  relayTimer = setInterval(() => void relayPending(logger), env.WEBHOOK_POLL_INTERVAL_MS);
  relayTimer.unref?.();
  void relayPending(logger);
}

export function stopRelay(): void {
  if (relayTimer) clearInterval(relayTimer);
  relayTimer = undefined;
}
