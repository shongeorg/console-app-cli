import { type DbLike, type Transaction, wallets } from "@lab/database";
import { NotFoundError } from "@lab/shared";
import { eq, sql } from "drizzle-orm";

export type AccountsDb = DbLike;

export async function lockWallet(
  tx: Transaction,
  id: string,
): Promise<typeof wallets.$inferSelect> {
  const [row] = await tx.select().from(wallets).where(eq(wallets.id, id)).limit(1).for("update");
  if (!row) throw new NotFoundError("Wallet");
  return row;
}

export async function adjustBalance(
  tx: Transaction,
  id: string,
  deltaMinor: bigint,
): Promise<void> {
  await tx
    .update(wallets)
    .set({
      balanceMinor: sql`${wallets.balanceMinor} + ${deltaMinor.toString()}::bigint`,
      version: sql`${wallets.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(wallets.id, id));
}
