import type { Currency } from "@lab/contracts";
import { parseMinor } from "@lab/shared";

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

export function assertBalanced(
  entries: ReadonlyArray<{ side: string; amountMinor: bigint | string }>,
): void {
  let debits = 0n;
  let credits = 0n;
  for (const entry of entries) {
    const amount = parseMinor(entry.amountMinor);
    if (entry.side === "debit") debits += amount;
    else if (entry.side === "credit") credits += amount;
    else throw new Error(`unsupported ledger side: ${entry.side}`);
  }
  if (debits !== credits) throw new Error("unbalanced double-entry posting");
}
