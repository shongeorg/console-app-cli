import type { Currency } from "@lab/contracts";
import { ledgerEntries, ledgerPostings, type Transaction } from "@lab/database";
import { formatMinor, newId } from "@lab/shared";
import { assertBalanced, type EntryView, type PostingView } from "./types";

export type PostingInput = {
  transferId: string;
  sourceWalletId: string;
  destinationWalletId: string;
  amountMinor: bigint;
  currency: Currency;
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
