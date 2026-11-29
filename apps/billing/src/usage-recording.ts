import { env } from "@finflow/config";
import { db, outbox, usageRecords } from "@finflow/database";
import { AppError } from "@finflow/shared";
import { and, eq } from "drizzle-orm";
import { viewUsage } from "./helpers.js";
import { releaseUsageReservation } from "./redis.js";

export type RecordUsageInput = {
  organizationId: string;
  metric: string;
  quantity: number;
  periodStart: Date;
  periodEnd: Date;
  idempotencyKey: string;
};

/**
 * Usage is durable in PostgreSQL and published as a versioned outbox event.
 * The unique (organizationId, idempotencyKey) index makes replay safe, and the
 * matching Redis reservation is released only after the durable insert.
 */
export async function recordUsageEvent(input: RecordUsageInput) {
  const outcome = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(usageRecords)
      .values({
        organizationId: input.organizationId,
        metric: input.metric,
        quantity: input.quantity,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        idempotencyKey: input.idempotencyKey,
      })
      .onConflictDoNothing({
        target: [usageRecords.organizationId, usageRecords.idempotencyKey],
      })
      .returning();

    const created = inserted[0];
    if (created) {
      await tx
        .insert(outbox)
        .values({
          aggregateType: "usage",
          aggregateId: String(created.id),
          eventType: "usage.recorded",
          eventVersion: 1,
          payload: {
            usageRecordId: created.id,
            organizationId: input.organizationId,
            metric: input.metric,
            quantity: input.quantity,
            periodStart: input.periodStart.toISOString(),
            periodEnd: input.periodEnd.toISOString(),
            idempotencyKey: input.idempotencyKey,
          },
          topic: env.KAFKA_TOPIC_BILLING,
          partitionKey: input.organizationId,
        })
        .onConflictDoNothing({
          target: [outbox.aggregateType, outbox.aggregateId, outbox.eventType, outbox.eventVersion],
        });
      return { usage: created, replayed: false };
    }

    const existing = await tx
      .select()
      .from(usageRecords)
      .where(
        and(
          eq(usageRecords.organizationId, input.organizationId),
          eq(usageRecords.idempotencyKey, input.idempotencyKey),
        ),
      )
      .limit(1);
    const replayed = existing[0];
    if (!replayed) throw new AppError("INTERNAL", "Idempotent usage insert failed", 500);
    return { usage: replayed, replayed: true };
  });

  if (!outcome.replayed) {
    try {
      await releaseUsageReservation(
        {
          organizationId: input.organizationId,
          metric: input.metric,
          periodEnd: input.periodEnd,
        },
        input.idempotencyKey,
      );
    } catch {
      // Redis is only an enforcement cache. PostgreSQL remains authoritative.
    }
  }

  return { ...viewUsage(outcome.usage, outcome.replayed), replayed: outcome.replayed };
}
