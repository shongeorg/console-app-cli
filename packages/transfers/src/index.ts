import { closeApiSql, iso, queryApi } from "@lab/database/bun-client";
import { formatMinor, NotFoundError } from "@lab/shared";
import { submitTransfer } from "./sql-runtime";
import type { TransferView } from "./types";

export type { SubmitTransferInput, TransferView } from "./types";
export { submitTransfer };

function view(row: Record<string, unknown>): TransferView {
  return {
    id: String(row.id),
    idempotencyKey: String(row.idempotency_key),
    sourceWalletId: String(row.source_wallet_id),
    destinationWalletId: String(row.destination_wallet_id),
    amountMinor: formatMinor(BigInt(String(row.amount_minor))),
    currency: String(row.currency),
    state: row.state as TransferView["state"],
    correlationId: String(row.correlation_id),
    failureReason: row.failure_reason == null ? null : String(row.failure_reason),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    postedAt: row.posted_at == null ? null : iso(row.posted_at),
  };
}

/** Backwards-compatible name for closing the API's single Bun.SQL pool. */
export async function closeTransferSql(): Promise<void> {
  await closeApiSql();
}

export async function getTransfer(id: string): Promise<TransferView> {
  const [row] = await queryApi(`select * from transfers.transfers where id = $1 limit 1`, [id]);
  if (!row) throw new NotFoundError("Transfer");
  return view(row);
}

export async function listTransfers(limit = 20): Promise<TransferView[]> {
  const rows = await queryApi(
    `select * from transfers.transfers
     order by created_at desc
     limit $1::int`,
    [Math.min(limit, 100)],
  );
  return rows.map(view);
}

export async function transfersForWallet(walletId: string, limit = 20): Promise<TransferView[]> {
  const rows = await queryApi(
    `select * from transfers.transfers
     where source_wallet_id = $1 and state = 'posted'
     order by created_at desc
     limit $2::int`,
    [walletId, Math.min(limit, 100)],
  );
  return rows.map(view);
}

export function isPostingComplete(transfer: TransferView): boolean {
  return transfer.state === "posted" && transfer.postedAt !== null;
}
