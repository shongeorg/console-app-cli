import {
  bigserial,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = timestamp("updated_at", { withTimezone: true }).defaultNow().notNull();

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    fullName: text("full_name"),
    status: text("status").notNull().default("active"),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    status: text("status").notNull().default("active"),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("organizations_slug_unique").on(table.slug)],
);

export const organizationMembers = pgTable(
  "organization_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"),
    createdAt,
  },
  (table) => [uniqueIndex("organization_members_unique").on(table.organizationId, table.userId)],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [uniqueIndex("api_keys_hash_unique").on(table.keyHash)],
);

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    currency: text("currency").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("active"),
    createdAt,
    updatedAt,
  },
  (table) => [index("ledger_accounts_organization_idx").on(table.organizationId)],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    sourceAccountId: uuid("source_account_id")
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: "restrict" }),
    destinationAccountId: uuid("destination_account_id")
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: "restrict" }),
    amountMinor: numeric("amount_minor", { precision: 24, scale: 0 }).notNull(),
    currency: text("currency").notNull(),
    description: text("description"),
    status: text("status").notNull().default("pending"),
    idempotencyKey: text("idempotency_key").notNull(),
    correlationId: text("correlation_id").notNull(),
    failureReason: text("failure_reason"),
    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("payments_idempotency_unique").on(table.organizationId, table.idempotencyKey),
    index("payments_organization_idx").on(table.organizationId, table.createdAt),
  ],
);

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "set null" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    amountMinor: numeric("amount_minor", { precision: 24, scale: 0 }).notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("pending"),
    correlationId: text("correlation_id").notNull(),
    reversalOf: uuid("reversal_of"),
    createdAt,
    updatedAt,
  },
  (table) => [
    index("transactions_organization_idx").on(table.organizationId, table.createdAt),
    uniqueIndex("transactions_payment_unique").on(table.paymentId),
  ],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: "restrict" }),
    side: text("side").notNull(),
    amountMinor: numeric("amount_minor", { precision: 24, scale: 0 }).notNull(),
    currency: text("currency").notNull(),
    createdAt,
  },
  (table) => [
    index("ledger_entries_transaction_idx").on(table.transactionId),
    index("ledger_entries_account_idx").on(table.accountId, table.createdAt),
    uniqueIndex("ledger_entries_transaction_side_unique").on(table.transactionId, table.side),
  ],
);

export const ledgerReversals = pgTable(
  "ledger_reversals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    originalTransactionId: uuid("original_transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "restrict" }),
    reversalTransactionId: uuid("reversal_transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "restrict" }),
    reason: text("reason").notNull(),
    createdAt,
  },
  (table) => [uniqueIndex("ledger_reversals_original_unique").on(table.originalTransactionId)],
);

export const outbox = pgTable(
  "outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    eventType: text("event_type").notNull(),
    eventVersion: integer("event_version").notNull().default(1),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    topic: text("topic").notNull(),
    partitionKey: text("partition_key").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt,
  },
  (table) => [index("outbox_unpublished_idx").on(table.publishedAt, table.createdAt)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: uuid("tenant_id"),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    traceId: text("trace_id"),
    requestId: text("request_id"),
    createdAt,
  },
  (table) => [index("audit_logs_tenant_idx").on(table.tenantId, table.createdAt)],
);

export const schema = {
  users,
  organizations,
  organizationMembers,
  apiKeys,
  payments,
  transactions,
  ledgerAccounts,
  ledgerEntries,
  ledgerReversals,
  outbox,
  auditLogs,
};
