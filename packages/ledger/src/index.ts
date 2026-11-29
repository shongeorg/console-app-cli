import type { Currency } from "@lab/contracts";
import { iso, queryApi } from "@lab/database/bun-client";
import { formatMinor, NotFoundError } from "@lab/shared";
import { assertBalanced, type EntryView, type PostingView } from "./types";

export type { EntryView, PostingView } from "./types";
export { assertBalanced } from "./types";

function entryView(row: Record<string, unknown>): EntryView {
  return {
    id: String(row.id),
    transferId: String(row.transfer_id),
    walletId: String(row.wallet_id),
    side: String(row.side) as EntryView["side"],
    amountMinor: formatMinor(BigInt(String(row.amount_minor))),
    currency: String(row.currency) as Currency,
    createdAt: iso(row.created_at),
  };
}

function postingView(row: Record<string, unknown>, entries: EntryView[]): PostingView {
  return {
    transferId: String(row.transfer_id),
    amountMinor: formatMinor(BigInt(String(row.amount_minor))),
    currency: String(row.currency) as Currency,
    debitEntryId: String(row.debit_entry_id),
    creditEntryId: String(row.credit_entry_id),
    entries,
  };
}

export async function getPosting(transferId: string): Promise<PostingView> {
  const [posting] = await queryApi(`select * from ledger.postings where transfer_id = $1 limit 1`, [
    transferId,
  ]);
  if (!posting) throw new NotFoundError("Ledger posting");

  const rows = await queryApi(
    `select * from ledger.entries
     where transfer_id = $1
     order by created_at asc`,
    [transferId],
  );
  const entries = rows.map(entryView);
  assertBalanced(entries);
  return postingView(posting, entries);
}

export async function getWalletEntries(walletId: string, limit = 50): Promise<EntryView[]> {
  const rows = await queryApi(
    `select * from ledger.entries
     where wallet_id = $1
     order by created_at asc
     limit $2::int`,
    [walletId, Math.min(limit, 200)],
  );
  return rows.map(entryView);
}

export async function walletTurnover(
  walletId: string,
): Promise<{ debits: string; credits: string }> {
  const [row] = await queryApi(
    `select
       coalesce(sum(amount_minor) filter (where side = 'debit'), 0) as debits,
       coalesce(sum(amount_minor) filter (where side = 'credit'), 0) as credits
     from ledger.entries
     where wallet_id = $1`,
    [walletId],
  );
  return {
    debits: formatMinor(BigInt(String(row?.debits ?? 0))),
    credits: formatMinor(BigInt(String(row?.credits ?? 0))),
  };
}
