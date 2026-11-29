import type { DomainEvent } from "@lab/contracts";
import { EVENT_TOPICS } from "@lab/contracts";
import {
  accountOutbox,
  type Database,
  type DbLike,
  db as defaultDb,
  type Transaction,
  transferOutbox,
} from "@lab/database";
import { newId, nowIso } from "@lab/shared";
import { and, asc, count, eq, lte, sql } from "drizzle-orm";

type OutboxTable = typeof accountOutbox;
type OutboxRow = typeof accountOutbox.$inferSelect;

const tables = {
  accounts: accountOutbox,
  transfers: transferOutbox as unknown as OutboxTable,
} as const;

export type OutboxSource = keyof typeof tables;
export type { OutboxRow };

export function topicFor(event: DomainEvent): string {
  return EVENT_TOPICS[event.eventType];
}

export async function insertOutboxEvent(
  tx: DbLike,
  source: OutboxSource,
  event: DomainEvent,
): Promise<OutboxRow> {
  const [row] = await tx
    .insert(tables[source])
    .values({
      id: newId("outbox"),
      aggregateId: event.eventType === "account.created.v1" ? event.accountId : event.transferId,
      eventType: event.eventType,
      topic: topicFor(event),
      payload: event as unknown as Record<string, unknown>,
    })
    .returning();
  if (!row) throw new Error("failed to insert outbox event");
  return row;
}

export async function claimBatch(
  source: OutboxSource,
  limit: number,
  database: DbLike = defaultDb,
): Promise<OutboxRow[]> {
  return database
    .select()
    .from(tables[source])
    .where(and(eq(tables[source].status, "pending"), lte(tables[source].nextAttemptAt, new Date())))
    .orderBy(asc(tables[source].nextAttemptAt))
    .limit(limit)
    .for("update");
}

export async function markPublished(
  tx: Transaction,
  source: OutboxSource,
  id: string,
): Promise<void> {
  await tx
    .update(tables[source])
    .set({ status: "published", publishedAt: new Date(), lastError: null })
    .where(eq(tables[source].id, id));
}

export async function markFailed(
  tx: Transaction,
  source: OutboxSource,
  row: OutboxRow,
  error: string,
  attempts: number,
  nextAttemptAt: Date,
  dead: boolean,
): Promise<void> {
  await tx
    .update(tables[source])
    .set({
      attempts,
      status: dead ? "dead" : "pending",
      nextAttemptAt,
      lastError: error.slice(0, 2000),
    })
    .where(eq(tables[source].id, row.id));
}

export async function pendingCount(
  source: OutboxSource,
  database: Database = defaultDb,
): Promise<number> {
  const [row] = await database
    .select({ value: count() })
    .from(tables[source])
    .where(eq(tables[source].status, "pending"));
  return row?.value ?? 0;
}

export async function touchPending(
  tx: Transaction,
  source: OutboxSource,
  id: string,
): Promise<void> {
  await tx
    .update(tables[source])
    .set({ nextAttemptAt: sql`now()` })
    .where(eq(tables[source].id, id));
}

export function retryTimestamp(attempts: number): Date {
  const delay = Math.min(60_000, 100 * 2 ** attempts);
  return new Date(Date.now() + delay);
}

export function outboxNow(): string {
  return nowIso();
}
