import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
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

/* identity — owned by apps/identity */
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    fullName: text("full_name"),
    status: text("status").notNull().default("active"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    mfaSecret: text("mfa_secret"),
    mfaEnabledAt: timestamp("mfa_enabled_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    replacedById: uuid("replaced_by_id"),
    userAgent: text("user_agent"),
    ipAddress: text("ip_address"),
    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("refresh_tokens_hash_unique").on(table.tokenHash),
    index("refresh_tokens_user_idx").on(table.userId, table.createdAt),
  ],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    type: text("type").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [
    uniqueIndex("auth_tokens_hash_unique").on(table.tokenHash),
    index("auth_tokens_user_idx").on(table.userId, table.type),
    check("auth_tokens_type_valid", sql`${table.type} in ('email_verification', 'password_reset')`),
  ],
);

/* organization — owned by apps/organization */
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
    role: text("role").notNull().default("viewer"),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("organization_members_unique").on(table.organizationId, table.userId)],
);

export const organizationInvitations = pgTable(
  "organization_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("viewer"),
    tokenHash: text("token_hash").notNull(),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt,
  },
  (table) => [
    uniqueIndex("organization_invitations_token_unique").on(table.tokenHash),
    index("organization_invitations_org_idx").on(table.organizationId, table.createdAt),
  ],
);

/* api-keys — owned by apps/api-keys */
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
    rateLimit: integer("rate_limit").notNull().default(1000),
    ipAllowlist: jsonb("ip_allowlist").$type<string[]>().notNull().default([]),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("api_keys_hash_unique").on(table.keyHash),
    index("api_keys_organization_idx").on(table.organizationId, table.createdAt),
  ],
);

/* ledger — owned by apps/ledger; accounts are referenced by payments */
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

/* payments — owned by apps/payments */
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
    provider: text("provider").notNull().default("mock"),
    providerReference: text("provider_reference"),
    idempotencyKey: text("idempotency_key").notNull(),
    correlationId: text("correlation_id").notNull(),
    failureReason: text("failure_reason"),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    refundedAmountMinor: numeric("refunded_amount_minor", {
      precision: 24,
      scale: 0,
    })
      .notNull()
      .default("0"),
    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("payments_idempotency_unique").on(table.organizationId, table.idempotencyKey),
    index("payments_organization_idx").on(table.organizationId, table.createdAt),
    check("payments_amount_positive", sql`${table.amountMinor} > 0`),
  ],
);

/* transactions — owned by apps/transactions */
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
    check("ledger_entries_side_valid", sql`${table.side} in ('debit', 'credit')`),
    check("ledger_entries_amount_positive", sql`${table.amountMinor} > 0`),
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

/* outbox — owned by apps/outbox, written transactionally by producing services */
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
    status: text("status").notNull().default("pending"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    deadLetteredAt: timestamp("dead_lettered_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt,
  },
  (table) => [
    index("outbox_unpublished_idx").on(table.publishedAt, table.createdAt),
    index("outbox_claim_idx").on(table.status, table.nextAttemptAt, table.createdAt, table.id),
    index("outbox_lease_idx").on(table.lockedAt),
    uniqueIndex("outbox_event_unique").on(
      table.aggregateType,
      table.aggregateId,
      table.eventType,
      table.eventVersion,
    ),
    check("outbox_status_valid", sql`${table.status} in ('pending', 'claimed', 'sent', 'dead')`),
  ],
);

/** Reset every lease/status field when an outbox event is requeued. */
export const outboxRequeueValues = {
  publishedAt: null,
  status: "pending",
  lockedAt: null,
  lockedBy: null,
  nextAttemptAt: null,
  deadLetteredAt: null,
  attempts: 0,
  lastError: null,
} as const;

/* audit — owned by apps/audit */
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

/* integrations — owned by apps/integrations */
export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    status: text("status").notNull().default("configured"),
    credentialsEncrypted: text("credentials_encrypted"),
    credentialsVersion: integer("credentials_version").notNull().default(1),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("integrations_org_provider_unique").on(table.organizationId, table.provider),
  ],
);

/* webhooks — owned by apps/webhooks */
export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    events: jsonb("events").$type<string[]>().notNull().default([]),
    secretEncrypted: text("secret_encrypted").notNull(),
    status: text("status").notNull().default("active"),
    createdAt,
    updatedAt,
  },
  (table) => [index("webhook_endpoints_org_idx").on(table.organizationId, table.createdAt)],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    eventVersion: integer("event_version").notNull().default(1),
    eventId: text("event_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    responseStatus: integer("response_status"),
    responseBody: text("response_body"),
    lastError: text("last_error"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deadLetteredAt: timestamp("dead_lettered_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("webhook_deliveries_event_unique").on(table.endpointId, table.eventId),
    index("webhook_deliveries_pending_idx").on(table.status, table.nextAttemptAt),
    index("webhook_deliveries_org_idx").on(table.organizationId, table.createdAt),
  ],
);

/* notifications — owned by apps/notifications */
export const notificationTemplates = pgTable(
  "notification_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    channel: text("channel").notNull().default("in_app"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("active"),
    createdAt,
    updatedAt,
  },
  (table) => [uniqueIndex("notification_templates_code_unique").on(table.code)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    channel: text("channel").notNull().default("in_app"),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("pending"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [
    index("notifications_org_idx").on(table.organizationId, table.createdAt),
    index("notifications_user_idx").on(table.userId, table.readAt),
  ],
);

/* billing — owned by apps/billing */
export const subscriptionPlans = pgTable("subscription_plans", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  priceMinor: numeric("price_minor", { precision: 24, scale: 0 }).notNull(),
  currency: text("currency").notNull().default("USD"),
  interval: text("interval").notNull().default("month"),
  trialDays: integer("trial_days").notNull().default(0),
  limits: jsonb("limits").$type<Record<string, number>>().notNull().default({}),
  status: text("status").notNull().default("active"),
  createdAt,
  updatedAt,
});

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    planCode: text("plan_code")
      .notNull()
      .references(() => subscriptionPlans.code, { onDelete: "restrict" }),
    status: text("status").notNull().default("trialing"),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }).notNull(),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }).notNull(),
    cancelAtPeriodEnd: text("cancel_at_period_end").notNull().default("false"),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (table) => [
    uniqueIndex("subscriptions_org_unique").on(table.organizationId),
    index("subscriptions_status_idx").on(table.status, table.currentPeriodEnd),
  ],
);

export const usageRecords = pgTable(
  "usage_records",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    quantity: integer("quantity").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt,
  },
  (table) => [
    uniqueIndex("usage_records_idempotency_unique").on(table.organizationId, table.idempotencyKey),
    index("usage_records_period_idx").on(table.organizationId, table.metric, table.periodStart),
  ],
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
      onDelete: "set null",
    }),
    number: text("number").notNull(),
    amountMinor: numeric("amount_minor", { precision: 24, scale: 0 }).notNull(),
    currency: text("currency").notNull().default("USD"),
    status: text("status").notNull().default("draft"),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    createdAt,
  },
  (table) => [uniqueIndex("invoices_number_unique").on(table.number)],
);

/* analytics — owned by apps/analytics; PostgreSQL read model, DynamoDB optional projection */
export const analyticsSnapshots = pgTable(
  "analytics_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    metrics: jsonb("metrics").$type<Record<string, number | string>>().notNull(),
    createdAt,
  },
  (table) => [
    uniqueIndex("analytics_snapshots_period_unique").on(
      table.organizationId,
      table.periodStart,
      table.periodEnd,
    ),
  ],
);

export const schema = {
  users,
  refreshTokens,
  authTokens,
  organizations,
  organizationMembers,
  organizationInvitations,
  apiKeys,
  ledgerAccounts,
  payments,
  transactions,
  ledgerEntries,
  ledgerReversals,
  outbox,
  auditLogs,
  integrations,
  webhookEndpoints,
  webhookDeliveries,
  notificationTemplates,
  notifications,
  subscriptionPlans,
  subscriptions,
  usageRecords,
  invoices,
  analyticsSnapshots,
};
