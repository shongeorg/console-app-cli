import { ledgerAccountCreateSchema, ledgerEntryListQuerySchema } from "@finflow/contracts";
import { db, ledgerAccounts, ledgerEntries } from "@finflow/database";
import { AppError, notFound } from "@finflow/shared";
import { desc, eq } from "drizzle-orm";
import type { Context } from "moleculer";

export function accountView(account: typeof ledgerAccounts.$inferSelect) {
  return {
    id: account.id,
    organizationId: account.organizationId,
    ownerId: account.ownerId,
    type: account.type,
    currency: account.currency,
    name: account.name,
    status: account.status,
    createdAt: account.createdAt.toISOString(),
  };
}

export function entryView(entry: typeof ledgerEntries.$inferSelect) {
  return {
    id: entry.id,
    transactionId: entry.transactionId,
    accountId: entry.accountId,
    side: entry.side,
    amountMinor: entry.amountMinor,
    currency: entry.currency,
    createdAt: entry.createdAt.toISOString(),
  };
}

export const ledgerActions = {
  async createAccount(ctx: Context) {
    const params = ctx.params as Record<string, unknown>;
    const input = ledgerAccountCreateSchema.parse(params);
    const organizationId = params.organizationId;
    if (typeof organizationId !== "string") {
      throw new AppError("VALIDATION_ERROR", "organizationId is required", 400);
    }

    const inserted = await db
      .insert(ledgerAccounts)
      .values({
        organizationId,
        ownerId: input.ownerId,
        type: input.type,
        currency: input.currency,
        name: input.name,
      })
      .returning();

    const account = inserted[0];
    if (!account) throw new AppError("INTERNAL", "Unable to create ledger account", 500);
    return accountView(account);
  },

  async listAccounts(ctx: Context<{ organizationId: string; limit?: number }>) {
    const limit = Math.min(Math.max(ctx.params.limit ?? 20, 1), 100);
    const rows = await db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.organizationId, ctx.params.organizationId))
      .orderBy(desc(ledgerAccounts.createdAt))
      .limit(limit);
    return { items: rows.map(accountView), limit };
  },

  async listEntries(ctx: Context) {
    const query = ledgerEntryListQuerySchema.parse(ctx.params);
    const rows = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.accountId, query.accountId))
      .orderBy(desc(ledgerEntries.createdAt))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(entryView), ...query };
  },

  async getAccount(ctx: Context<{ id: string }>) {
    const found = await db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.id, ctx.params.id))
      .limit(1);
    const account = found[0];
    if (!account) throw notFound("Ledger account");
    return accountView(account);
  },
};
