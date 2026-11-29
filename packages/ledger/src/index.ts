import type { Currency } from "@lab/contracts";
import {
  type Database,
  db as defaultDb,
  ledgerEntries,
  ledgerPostings,
  type Transaction,
} from "@lab/database";
import { formatMinor, NotFoundError, newId } from "@lab/shared";
import { asc, eq, sql } from "drizzle-orm";

export type PostingInput = {
  transferId: string;
  sourceWalletId: string;
  destinationWalletId: string;
  amountMinor: bigint;
  currency: Currency;
};

export type EntryView = {
  id: string;
  transferId: string;
  walletId: string;
  side: "debit" | "credit";
  amountMinor: string;
  currency: Currency;
  createdAt: string;
};

export type PostingView = {
  transferId: string;
  amountMinor: string;
  currency: Currency;
  debitEntryId: string;
  creditEntryId: string;
  entries: EntryView[];
};

function entryView(row: typeof ledgerEntries.$inferSelect): EntryView {
  return {
    id: row.id,
    transferId: row.transferId,
    walletId: row.walletId,
    side: row.side,
    amountMinor: formatMinor(row.amountMinor),
    currency: row.currency,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function postDoubleEntry(tx: Transaction, input: PostingInput): Promise<PostingView> {
  if (input.amountMinor <= 0n) throw new Error("ledger amount must be positive");

  const debitId = newId("led");
  const creditId = newId("led");
  const now = new Date();

  const [debit] = await tx
    .insert(ledgerEntries)
    .values({
      id: debitId,
      transferId: input.transferId,
      walletId: input.sourceWalletId,
      side: "debit",
      amountMinor: input.amountMinor,
      currency: input.currency,
      createdAt: now,
    })
    .returning();
  const [credit] = await tx
    .insert(ledgerEntries)
    .values({
      id: creditId,
      transferId: input.transferId,
      walletId: input.destinationWalletId,
      side: "credit",
      amountMinor: input.amountMinor,
      currency: input.currency,
      createdAt: now,
    })
    .returning();
  const [posting] = await tx
    .insert(ledgerPostings)
    .values({
      transferId: input.transferId,
      amountMinor: input.amountMinor,
      currency: input.currency,
      debitEntryId: debitId,
      creditEntryId: creditId,
      createdAt: now,
    })
    .returning();

  if (!debit || !credit || !posting) throw new Error("ledger posting failed");
  assertBalanced([debit, credit]);
  return postingView(posting, [debit, credit]);
}

function postingView(
  row: typeof ledgerPostings.$inferSelect,
  entries: (typeof ledgerEntries.$inferSelect)[],
): PostingView {
  return {
    transferId: row.transferId,
    amountMinor: formatMinor(row.amountMinor),
    currency: row.currency,
    debitEntryId: row.debitEntryId,
    creditEntryId: row.creditEntryId,
    entries: entries.map(entryView),
  };
}

export function assertBalanced(
  entries: ReadonlyArray<{ side: string; amountMinor: bigint }>,
): void {
  let debits = 0n;
  let credits = 0n;
  for (const entry of entries) {
    if (entry.side === "debit") debits += entry.amountMinor;
    else if (entry.side === "credit") credits += entry.amountMinor;
    else throw new Error(`unsupported ledger side: ${entry.side}`);
  }
  if (debits !== credits) throw new Error("unbalanced double-entry posting");
}

export async function getPosting(
  transferId: string,
  database: Database = defaultDb,
): Promise<PostingView> {
  const [posting] = await database
    .select()
    .from(ledgerPostings)
    .where(eq(ledgerPostings.transferId, transferId))
    .limit(1);
  if (!posting) throw new NotFoundError("Ledger posting");
  const entries = await database
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.transferId, transferId))
    .orderBy(asc(ledgerEntries.createdAt));
  assertBalanced(entries);
  return postingView(posting, entries);
}

export async function getWalletEntries(
  walletId: string,
  limit = 50,
  database: Database = defaultDb,
): Promise<EntryView[]> {
  const rows = await database
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.walletId, walletId))
    .orderBy(asc(ledgerEntries.createdAt))
    .limit(Math.min(limit, 200));
  return rows.map(entryView);
}

export async function walletTurnover(
  walletId: string,
  database: Database = defaultDb,
): Promise<{ debits: string; credits: string }> {
  const [row] = await database
    .select({
      debits: sql<bigint>`coalesce(sum(${ledgerEntries.amountMinor}) filter (where ${ledgerEntries.side} = 'debit'), 0)`,
      credits: sql<bigint>`coalesce(sum(${ledgerEntries.amountMinor}) filter (where ${ledgerEntries.side} = 'credit'), 0)`,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.walletId, walletId));
  return {
    debits: formatMinor(row?.debits ?? 0n),
    credits: formatMinor(row?.credits ?? 0n),
  };
}
