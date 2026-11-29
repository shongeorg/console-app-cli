import { env } from "@lab/config";
import type { AccountCreatedEvent, CreateAccountRequest, Currency } from "@lab/contracts";
import {
  accounts,
  type Database,
  type DbLike,
  db as defaultDb,
  type Transaction,
  wallets,
} from "@lab/database";
import { createLogger } from "@lab/observability";
import { insertOutboxEvent } from "@lab/outbox";
import { formatMinor, NotFoundError, newId, nonNegativeMinor, parseMinor } from "@lab/shared";
import { eq, sql } from "drizzle-orm";
import { createClient, type RedisClientType } from "redis";

const log = createLogger("accounts");
const CACHE_TTL_SECONDS = 30;

let redisPromise: Promise<RedisClientType | null> | null = null;

export async function getRedis(): Promise<RedisClientType | null> {
  if (!redisPromise) {
    const client = createClient({ url: env.LAB_REDIS_URL });
    client.on("error", (error) => log.warn({ err: error.message }, "redis unavailable"));
    redisPromise = client
      .connect()
      .then(() => client)
      .catch(() => null);
  }
  return redisPromise;
}

export async function closeRedis(): Promise<void> {
  const client = await redisPromise;
  if (client?.isOpen) await client.quit();
  redisPromise = null;
}

export type AccountView = {
  id: string;
  customerId: string;
  currency: Currency;
  status: string;
  createdAt: string;
};

export type WalletView = {
  id: string;
  accountId: string;
  currency: Currency;
  balanceMinor: string;
  version: number;
};

function accountView(row: typeof accounts.$inferSelect): AccountView {
  return {
    id: row.id,
    customerId: row.customerId,
    currency: row.currency,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function walletView(row: typeof wallets.$inferSelect): WalletView {
  return {
    id: row.id,
    accountId: row.accountId,
    currency: row.currency,
    balanceMinor: formatMinor(row.balanceMinor),
    version: row.version,
  };
}

export async function createAccount(
  request: CreateAccountRequest,
  correlationId: string,
  database: Database = defaultDb,
): Promise<{ account: AccountView; wallet: WalletView }> {
  const openingBalance = nonNegativeMinor(request.initialBalanceMinor);
  const accountId = newId("acct");
  const walletId = newId("wal");

  return database.transaction(async (tx) => {
    const [account] = await tx
      .insert(accounts)
      .values({
        id: accountId,
        customerId: request.customerId,
        currency: request.currency,
      })
      .returning();
    const [wallet] = await tx
      .insert(wallets)
      .values({
        id: walletId,
        accountId,
        currency: request.currency,
        balanceMinor: openingBalance,
      })
      .returning();
    if (!account || !wallet) throw new Error("account creation failed");

    const event: AccountCreatedEvent = {
      eventId: newId("evt"),
      eventType: "account.created.v1",
      version: 1,
      occurredAt: new Date().toISOString(),
      correlationId,
      accountId,
      walletId,
      currency: request.currency,
    };
    await insertOutboxEvent(tx, "accounts", event);

    return { account: accountView(account), wallet: walletView(wallet) };
  });
}

export async function getAccount(id: string, database: Database = defaultDb): Promise<AccountView> {
  const [row] = await database.select().from(accounts).where(eq(accounts.id, id)).limit(1);
  if (!row) throw new NotFoundError("Account");
  return accountView(row);
}

export async function getWallet(id: string, database: Database = defaultDb): Promise<WalletView> {
  const [row] = await database.select().from(wallets).where(eq(wallets.id, id)).limit(1);
  if (!row) throw new NotFoundError("Wallet");
  return walletView(row);
}

export async function getWalletCached(
  id: string,
  redisOverride?: RedisClientType | null,
): Promise<WalletView> {
  const redis = redisOverride === undefined ? await getRedis() : redisOverride;
  if (redis) {
    const cached = await redis.get(`wallet:${id}`).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as WalletView;
      } catch {
        await redis.del(`wallet:${id}`).catch(() => null);
      }
    }
  }

  const wallet = await getWallet(id);
  if (redis) {
    await redis
      .set(`wallet:${id}`, JSON.stringify(wallet), { EX: CACHE_TTL_SECONDS })
      .catch(() => null);
  }
  return wallet;
}

export async function invalidateWallet(id: string): Promise<void> {
  const redis = await getRedis();
  if (redis) await redis.del(`wallet:${id}`).catch(() => null);
}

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

export async function createFixtureWallets(
  count: number,
  seed: number,
  openingBalanceMinor: string,
  database: Database = defaultDb,
): Promise<string[]> {
  const opening = nonNegativeMinor(openingBalanceMinor);
  const ids: string[] = [];

  // Multi-row inserts keep setup fast enough for the 8k-wallet 100k profile.
  const chunkSize = 500;
  await database.transaction(async (tx) => {
    for (let start = 0; start < count; start += chunkSize) {
      const chunk = Array.from({ length: Math.min(chunkSize, count - start) }, (_, offset) => {
        const index = start + offset;
        return {
          accountId: `acct_fixture_${seed}_${index}`,
          walletId: `wal_fixture_${seed}_${index}`,
          customerId: `synthetic-${seed}-${index}`,
        };
      });
      await tx
        .insert(accounts)
        .values(
          chunk.map((item) => ({
            id: item.accountId,
            customerId: item.customerId,
            currency: "USD" as const,
          })),
        )
        .onConflictDoNothing();
      await tx
        .insert(wallets)
        .values(
          chunk.map((item) => ({
            id: item.walletId,
            accountId: item.accountId,
            currency: "USD" as const,
            balanceMinor: opening,
          })),
        )
        .onConflictDoNothing();
      ids.push(...chunk.map((item) => item.walletId));
    }
  });

  for (let start = 0; start < ids.length; start += chunkSize) {
    await Promise.all(ids.slice(start, start + chunkSize).map((id) => invalidateWallet(id)));
  }
  return ids;
}

export function walletOpeningBalance(value: unknown): bigint {
  return parseMinor(value);
}

export function isActiveAccount(status: string): boolean {
  return status === "active";
}

export function balanceOf(row: typeof wallets.$inferSelect): bigint {
  return parseMinor(row.balanceMinor);
}

export type AccountsDb = DbLike;
