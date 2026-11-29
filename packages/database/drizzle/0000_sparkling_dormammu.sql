CREATE SCHEMA "accounts";
--> statement-breakpoint
CREATE SCHEMA "ledger";
--> statement-breakpoint
CREATE SCHEMA "transfers";
--> statement-breakpoint
CREATE TABLE "accounts"."outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"aggregate_id" text NOT NULL,
	"event_type" text NOT NULL,
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "accounts"."accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "accounts"."wallets" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"currency" text NOT NULL,
	"balance_minor" bigint DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_balance_nonnegative" CHECK ("accounts"."wallets"."balance_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ledger"."entries" (
	"id" text PRIMARY KEY NOT NULL,
	"transfer_id" text NOT NULL,
	"wallet_id" text NOT NULL,
	"side" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_amount_positive" CHECK ("ledger"."entries"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "ledger"."postings" (
	"transfer_id" text PRIMARY KEY NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"debit_entry_id" text NOT NULL,
	"credit_entry_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_postings_amount_positive" CHECK ("ledger"."postings"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "transfers"."outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"aggregate_id" text NOT NULL,
	"event_type" text NOT NULL,
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "transfers"."transfers" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"source_wallet_id" text NOT NULL,
	"destination_wallet_id" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"correlation_id" text NOT NULL,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	CONSTRAINT "transfers_amount_positive" CHECK ("transfers"."transfers"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "accounts"."wallets" ADD CONSTRAINT "wallets_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "accounts"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_outbox_pending_idx" ON "accounts"."outbox" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "account_outbox_aggregate_idx" ON "accounts"."outbox" USING btree ("aggregate_id");--> statement-breakpoint
CREATE INDEX "accounts_customer_idx" ON "accounts"."accounts" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "wallets_account_idx" ON "accounts"."wallets" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_entries_transfer_side_uidx" ON "ledger"."entries" USING btree ("transfer_id","side");--> statement-breakpoint
CREATE INDEX "ledger_entries_wallet_idx" ON "ledger"."entries" USING btree ("wallet_id","created_at");--> statement-breakpoint
CREATE INDEX "transfer_outbox_pending_idx" ON "transfers"."outbox" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "transfer_outbox_aggregate_idx" ON "transfers"."outbox" USING btree ("aggregate_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transfers_idempotency_key_uidx" ON "transfers"."transfers" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "transfers_source_wallet_idx" ON "transfers"."transfers" USING btree ("source_wallet_id");--> statement-breakpoint
CREATE INDEX "transfers_created_at_idx" ON "transfers"."transfers" USING btree ("created_at");