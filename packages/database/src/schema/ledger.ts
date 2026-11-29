import { currencies } from "@lab/contracts";
import { sql } from "drizzle-orm";
import { bigint, check, index, pgSchema, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const ledgerSchema = pgSchema("ledger");

export const ledgerEntries = ledgerSchema.table(
  "entries",
  {
    id: text("id").primaryKey(),
    transferId: text("transfer_id").notNull(),
    walletId: text("wallet_id").notNull(),
    side: text("side", { enum: ["debit", "credit"] }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency", { enum: currencies }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("ledger_entries_transfer_side_uidx").on(table.transferId, table.side),
    index("ledger_entries_wallet_idx").on(table.walletId, table.createdAt),
    check("ledger_entries_amount_positive", sql`${table.amountMinor} > 0`),
  ],
);

export const ledgerPostings = ledgerSchema.table(
  "postings",
  {
    transferId: text("transfer_id").primaryKey(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency", { enum: currencies }).notNull(),
    debitEntryId: text("debit_entry_id").notNull(),
    creditEntryId: text("credit_entry_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check("ledger_postings_amount_positive", sql`${table.amountMinor} > 0`)],
);
