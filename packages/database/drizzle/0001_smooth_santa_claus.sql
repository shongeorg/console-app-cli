CREATE UNIQUE INDEX "outbox_event_unique" ON "outbox" USING btree ("aggregate_type","aggregate_id","event_type","event_version");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_side_valid" CHECK ("ledger_entries"."side" in ('debit', 'credit'));--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_positive" CHECK ("ledger_entries"."amount_minor" > 0);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount_minor" > 0);