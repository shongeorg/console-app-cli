import { currencies } from "@lab/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const transfersSchema = pgSchema("transfers");

export const transfers = transfersSchema.table(
  "transfers",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull(),
    sourceWalletId: text("source_wallet_id").notNull(),
    destinationWalletId: text("destination_wallet_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency", { enum: currencies }).notNull(),
    state: text("state", { enum: ["pending", "posted", "failed"] })
      .notNull()
      .default("pending"),
    correlationId: text("correlation_id").notNull(),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("transfers_idempotency_key_uidx").on(table.idempotencyKey),
    index("transfers_source_wallet_idx").on(table.sourceWalletId),
    index("transfers_created_at_idx").on(table.createdAt),
    check("transfers_amount_positive", sql`${table.amountMinor} > 0`),
  ],
);

export const transferOutbox = transfersSchema.table(
  "outbox",
  {
    id: text("id").primaryKey(),
    aggregateId: text("aggregate_id").notNull(),
    eventType: text("event_type").notNull(),
    topic: text("topic").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    status: text("status", { enum: ["pending", "published", "dead"] })
      .notNull()
      .default("pending"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    index("transfer_outbox_pending_idx").on(table.status, table.nextAttemptAt),
    index("transfer_outbox_aggregate_idx").on(table.aggregateId),
  ],
);
