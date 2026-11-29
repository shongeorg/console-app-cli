import { env } from "@lab/config";
import type { AccountCreatedEvent, CreateAccountRequest, Currency } from "@lab/contracts";
import { EVENT_TOPICS } from "@lab/contracts";
import { getApiSql, iso, queryApi, queryFactory, type SqlQuery } from "@lab/database/bun-client";
import { createLogger } from "@lab/observability";
import { formatMinor, NotFoundError, newId, nonNegativeMinor, parseMinor } from "@lab/shared";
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

function accountView(row: Record<string, unknown>): AccountView {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    currency: String(row.currency) as Currency,
    status: String(row.status),
    createdAt: iso(row.created_at),
  };
}

function walletView(row: Record<string, unknown>): WalletView {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    currency: String(row.currency) as Currency,
    balanceMinor: formatMinor(BigInt(String(row.balance_minor))),
    version: Number(row.version),
  };
}

async function begin(queryFn: SqlQuery): Promise<void> {
  await queryFn("begin");
}

async function commit(queryFn: SqlQuery): Promise<void> {
  await queryFn("commit");
}

async function rollback(queryFn: SqlQuery): Promise<void> {
  await queryFn("rollback").catch(() => undefined);
}

export async function createAccount(
  request: CreateAccountRequest,
  correlationId: string,
): Promise<{ account: AccountView; wallet: WalletView }> {
  const openingBalance = nonNegativeMinor(request.initialBalanceMinor);
  const accountId = newId("acct");
  const walletId = newId("wal");
  const reserved = await getApiSql().reserve();
  const txQuery = queryFactory(reserved as never);

  try {
    await begin(txQuery);
    try {
      const [account] = await txQuery(
        `insert into accounts.accounts (id, customer_id, currency)
         values ($1, $2, $3)
         returning *`,
        [accountId, request.customerId, request.currency],
      );
      const [wallet] = await txQuery(
        `insert into accounts.wallets (id, account_id, currency, balance_minor)
         values ($1, $2, $3, $4::bigint)
         returning *`,
        [walletId, accountId, request.currency, openingBalance.toString()],
      );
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
      await txQuery(
        `insert into accounts.outbox
           (id, aggregate_id, event_type, topic, payload, created_at)
         values ($1, $2, $3, $4, $5::jsonb, now())`,
        [
          newId("outbox"),
          event.accountId,
          event.eventType,
          EVENT_TOPICS[event.eventType],
          JSON.stringify(event),
        ],
      );

      await commit(txQuery);
      return { account: accountView(account), wallet: walletView(wallet) };
    } catch (error) {
      await rollback(txQuery);
      throw error;
    }
  } finally {
    reserved.release();
  }
}

export async function getAccount(id: string): Promise<AccountView> {
  const [row] = await queryApi(`select * from accounts.accounts where id = $1 limit 1`, [id]);
  if (!row) throw new NotFoundError("Account");
  return accountView(row);
}

export async function getWallet(id: string): Promise<WalletView> {
  const [row] = await queryApi(`select * from accounts.wallets where id = $1 limit 1`, [id]);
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

function multiValues(rows: number, casts: string[], start = 1): string {
  return Array.from(
    { length: rows },
    (_, rowIndex) =>
      `(${casts
        .map((cast, columnIndex) => `$${start + rowIndex * casts.length + columnIndex}${cast}`)
        .join(", ")})`,
  ).join(", ");
}

export async function createFixtureWallets(
  count: number,
  seed: number,
  openingBalanceMinor: string,
): Promise<string[]> {
  const opening = nonNegativeMinor(openingBalanceMinor).toString();
  const ids: string[] = [];
  const chunkSize = 500;
  const reserved = await getApiSql().reserve();
  const txQuery = queryFactory(reserved as never);

  try {
    await begin(txQuery);
    try {
      for (let start = 0; start < count; start += chunkSize) {
        const chunk = Array.from({ length: Math.min(chunkSize, count - start) }, (_, offset) => {
          const index = start + offset;
          return {
            accountId: `acct_fixture_${seed}_${index}`,
            walletId: `wal_fixture_${seed}_${index}`,
            customerId: `synthetic-${seed}-${index}`,
          };
        });

        const accountValues: string[] = [];
        const accountParams: string[] = [];
        for (const item of chunk) {
          accountValues.push(`($${accountParams.length + 1}, $${accountParams.length + 2}, 'USD')`);
          accountParams.push(item.accountId, item.customerId);
        }
        await txQuery(
          `insert into accounts.accounts (id, customer_id, currency)
           values ${accountValues.join(", ")}
           on conflict do nothing`,
          accountParams,
        );

        const walletParams: string[] = [];
        for (const item of chunk) {
          walletParams.push(item.walletId, item.accountId, "USD", opening);
        }
        await txQuery(
          `insert into accounts.wallets (id, account_id, currency, balance_minor)
           values ${multiValues(chunk.length, ["", "", "", "::bigint"])}
           on conflict do nothing`,
          walletParams,
        );

        ids.push(...chunk.map((item) => item.walletId));
      }
      await commit(txQuery);
    } catch (error) {
      await rollback(txQuery);
      throw error;
    }
  } finally {
    reserved.release();
  }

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

export function balanceOf(row: { balanceMinor?: unknown; balance_minor?: unknown }): bigint {
  const value = row.balanceMinor ?? row.balance_minor;
  return parseMinor(value);
}
