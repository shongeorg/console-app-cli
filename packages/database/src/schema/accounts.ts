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
} from "drizzle-orm/pg-core";

export const accountsSchema = pgSchema("accounts");

export const accounts = accountsSchema.table(
  "accounts",
  {
    id: text("id").primaryKey(),
    customerId: text("customer_id").notNull(),
    currency: text("currency", { enum: currencies }).notNull(),
    status: text("status", { enum: ["active", "closed"] })
      .notNull()
      .default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("accounts_customer_idx").on(table.customerId)],
);

export const wallets = accountsSchema.table(
  "wallets",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    currency: text("currency", { enum: currencies }).notNull(),
    balanceMinor: bigint("balance_minor", { mode: "bigint" }).notNull().default(sql`0`),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("wallets_account_idx").on(table.accountId),
    check("wallets_balance_nonnegative", sql`${table.balanceMinor} >= 0`),
  ],
);

export const accountOutbox = accountsSchema.table(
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
    index("account_outbox_pending_idx").on(table.status, table.nextAttemptAt),
    index("account_outbox_aggregate_idx").on(table.aggregateId),
  ],
);
