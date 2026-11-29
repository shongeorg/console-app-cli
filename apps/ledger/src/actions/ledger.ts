import { ledgerAccountCreateSchema, ledgerEntryListQuerySchema } from "@finflow/contracts";
import { db, ledgerAccounts, ledgerEntries, ledgerReversals } from "@finflow/database";
import {
  AppError,
  assertInternalCall,
  notFound,
  recordAudit,
  requireTenant,
} from "@finflow/shared";
import { and, desc, eq, sql } from "drizzle-orm";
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

async function accountFor(id: string) {
  const found = await db.select().from(ledgerAccounts).where(eq(ledgerAccounts.id, id)).limit(1);
  const account = found[0];
  if (!account) throw notFound("Ledger account");
  return account;
}

export const ledgerActions = {
  async createAccount(ctx: Context) {
    const params = ctx.params as Record<string, unknown>;
    const input = ledgerAccountCreateSchema.parse(params);
    const tenant = await requireTenant(ctx, params.organizationId, "finance_manager");
    if (input.ownerId !== tenant.user.id) {
      throw new AppError("FORBIDDEN", "An account can only be created for yourself", 403);
    }

    const inserted = await db
      .insert(ledgerAccounts)
      .values({
        organizationId: tenant.organizationId,
        ownerId: tenant.user.id,
        type: input.type,
        currency: input.currency,
        name: input.name,
      })
      .returning();
    const account = inserted[0];
    if (!account) throw new AppError("INTERNAL", "Unable to create ledger account", 500);
    await recordAudit(ctx, {
      action: "ledger.account.created",
      targetType: "ledger_account",
      targetId: account.id,
      organizationId: tenant.organizationId,
      metadata: { name: account.name, type: account.type, currency: account.currency },
    });
    return accountView(account);
  },

  async listAccounts(ctx: Context<{ organizationId: string; limit?: number }>) {
    const tenant = await requireTenant(ctx, ctx.params.organizationId);
    const limit = Math.min(Math.max(ctx.params.limit ?? 20, 1), 100);
    const rows = await db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.organizationId, tenant.organizationId))
      .orderBy(desc(ledgerAccounts.createdAt))
      .limit(limit);
    return { items: rows.map(accountView), limit };
  },

  async listEntries(ctx: Context) {
    const query = ledgerEntryListQuerySchema.parse(ctx.params);
    const account = await accountFor(query.accountId);
    await requireTenant(ctx, account.organizationId);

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
    const account = await accountFor(ctx.params.id);
    await requireTenant(ctx, account.organizationId);
    return accountView(account);
  },

  async balances(ctx: Context<{ organizationId: string; accountId?: string }>) {
    const tenant = await requireTenant(ctx, ctx.params.organizationId);
    const conditions = [eq(ledgerAccounts.organizationId, tenant.organizationId)];
    if (ctx.params.accountId) conditions.push(eq(ledgerAccounts.id, ctx.params.accountId));

    const rows = await db
      .select({
        accountId: ledgerAccounts.id,
        name: ledgerAccounts.name,
        currency: ledgerAccounts.currency,
        debit: sql<string>`coalesce(sum(${ledgerEntries.amountMinor}) filter (where ${ledgerEntries.side} = 'debit'), '0')`,
        credit: sql<string>`coalesce(sum(${ledgerEntries.amountMinor}) filter (where ${ledgerEntries.side} = 'credit'), '0')`,
      })
      .from(ledgerAccounts)
      .leftJoin(ledgerEntries, eq(ledgerEntries.accountId, ledgerAccounts.id))
      .where(and(...conditions))
      .groupBy(ledgerAccounts.id, ledgerAccounts.name, ledgerAccounts.currency);

    return {
      items: rows.map((row) => ({
        ...row,
        netMinor: (BigInt(row.debit) - BigInt(row.credit)).toString(),
      })),
    };
  },

  async reconcile(ctx: Context<{ transactionId: string }>) {
    const rows = await db
      .select({
        side: ledgerEntries.side,
        total: sql<string>`sum(${ledgerEntries.amountMinor})`,
      })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.transactionId, ctx.params.transactionId))
      .groupBy(ledgerEntries.side);
    const first = await db
      .select({ organizationId: ledgerAccounts.organizationId })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerEntries.accountId, ledgerAccounts.id))
      .where(eq(ledgerEntries.transactionId, ctx.params.transactionId))
      .limit(1);
    const organizationId = first[0]?.organizationId;
    if (!organizationId) throw notFound("Transaction entries");
    await requireTenant(ctx, organizationId, "accountant");

    const debit = BigInt(rows.find((row) => row.side === "debit")?.total ?? "0");
    const credit = BigInt(rows.find((row) => row.side === "credit")?.total ?? "0");
    return {
      transactionId: ctx.params.transactionId,
      debitMinor: debit.toString(),
      creditMinor: credit.toString(),
      balanced: debit === credit && debit > 0n,
    };
  },

  async accountBelongsToOrganization(ctx: Context<{ accountId: string; organizationId: string }>) {
    assertInternalCall(ctx);
    const found = await db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.id, ctx.params.accountId),
          eq(ledgerAccounts.organizationId, ctx.params.organizationId),
        ),
      )
      .limit(1);
    return found.length > 0;
  },

  async recordReversal(
    ctx: Context<{
      originalTransactionId: string;
      reversalTransactionId: string;
      reason: string;
    }>,
  ) {
    assertInternalCall(ctx);
    await db
      .insert(ledgerReversals)
      .values({
        originalTransactionId: ctx.params.originalTransactionId,
        reversalTransactionId: ctx.params.reversalTransactionId,
        reason: ctx.params.reason,
      })
      .onConflictDoNothing({ target: ledgerReversals.originalTransactionId });
    return { recorded: true };
  },
};
