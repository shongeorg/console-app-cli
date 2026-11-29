import {
  db,
  ledgerAccounts,
  ledgerEntries,
  organizations,
  payments,
  transactions,
} from "@finflow/database";
import { and, count, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { DAY_MS, enumerateDays, resolveRange } from "./dates.js";

type FilterColumn = Parameters<typeof gte>[0];
export type Period = { start: Date; end: Date };
export type OverviewMetrics = {
  payments: number;
  transactions: number;
  ledgerEntries: number;
  organizations: number;
};
export type TimeseriesPoint = {
  date: string;
  payments: number;
  transactions: number;
  ledgerEntries: number;
};

function inPeriod(column: FilterColumn, period?: Period) {
  if (!period) return undefined;
  return and(gte(column, period.start), lt(column, period.end));
}

function zeroMetrics(): OverviewMetrics {
  return { payments: 0, transactions: 0, ledgerEntries: 0, organizations: 0 };
}

/** All counts are derived from PostgreSQL rows authorized for the given tenant IDs. */
export async function countMetrics(
  organizationIds: readonly string[],
  period?: Period,
): Promise<OverviewMetrics> {
  if (organizationIds.length === 0) return zeroMetrics();

  const [[paymentCount], [transactionCount], [entryCount], [organizationCount]] = await Promise.all(
    [
      db
        .select({ value: count() })
        .from(payments)
        .where(
          and(
            inArray(payments.organizationId, organizationIds),
            inPeriod(payments.createdAt, period),
          ),
        ),
      db
        .select({ value: count() })
        .from(transactions)
        .where(
          and(
            inArray(transactions.organizationId, organizationIds),
            inPeriod(transactions.createdAt, period),
          ),
        ),
      db
        .select({ value: count() })
        .from(ledgerEntries)
        .innerJoin(ledgerAccounts, eq(ledgerEntries.accountId, ledgerAccounts.id))
        .where(
          and(
            inArray(ledgerAccounts.organizationId, organizationIds),
            inPeriod(ledgerEntries.createdAt, period),
          ),
        ),
      db
        .select({ value: count() })
        .from(organizations)
        .where(
          and(
            inArray(organizations.id, organizationIds),
            inPeriod(organizations.createdAt, period),
          ),
        ),
    ],
  );

  return {
    payments: paymentCount?.value ?? 0,
    transactions: transactionCount?.value ?? 0,
    ledgerEntries: entryCount?.value ?? 0,
    organizations: organizationCount?.value ?? 0,
  };
}

const dayExpression = (column: FilterColumn) =>
  sql<string>`to_char(date_trunc('day', ${column} at time zone 'UTC'), 'YYYY-MM-DD')`;
const dayGroup = (column: FilterColumn) => sql`date_trunc('day', ${column} at time zone 'UTC')`;

export async function buildTimeseries(
  organizationIds: readonly string[],
  from?: string,
  to?: string,
): Promise<{ from: string; to: string; items: TimeseriesPoint[] }> {
  const { start, end } = resolveRange(from, to);
  const keys = enumerateDays(start, end);
  if (organizationIds.length === 0) {
    return {
      from: keys[0] ?? "",
      to: keys[keys.length - 1] ?? "",
      items: keys.map((date) => ({ date, payments: 0, transactions: 0, ledgerEntries: 0 })),
    };
  }

  const endExclusive = new Date(end.getTime() + DAY_MS);
  const [paymentRows, transactionRows, entryRows] = await Promise.all([
    db
      .select({ date: dayExpression(payments.createdAt), value: count() })
      .from(payments)
      .where(
        and(
          inArray(payments.organizationId, organizationIds),
          gte(payments.createdAt, start),
          lt(payments.createdAt, endExclusive),
        ),
      )
      .groupBy(dayGroup(payments.createdAt)),
    db
      .select({ date: dayExpression(transactions.createdAt), value: count() })
      .from(transactions)
      .where(
        and(
          inArray(transactions.organizationId, organizationIds),
          gte(transactions.createdAt, start),
          lt(transactions.createdAt, endExclusive),
        ),
      )
      .groupBy(dayGroup(transactions.createdAt)),
    db
      .select({ date: dayExpression(ledgerEntries.createdAt), value: count() })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerEntries.accountId, ledgerAccounts.id))
      .where(
        and(
          inArray(ledgerAccounts.organizationId, organizationIds),
          gte(ledgerEntries.createdAt, start),
          lt(ledgerEntries.createdAt, endExclusive),
        ),
      )
      .groupBy(dayGroup(ledgerEntries.createdAt)),
  ]);

  const points = new Map<string, TimeseriesPoint>(
    keys.map((date) => [date, { date, payments: 0, transactions: 0, ledgerEntries: 0 }]),
  );
  for (const row of paymentRows) {
    const point = points.get(row.date);
    if (point) point.payments = row.value;
  }
  for (const row of transactionRows) {
    const point = points.get(row.date);
    if (point) point.transactions = row.value;
  }
  for (const row of entryRows) {
    const point = points.get(row.date);
    if (point) point.ledgerEntries = row.value;
  }

  return { from: keys[0] ?? "", to: keys[keys.length - 1] ?? "", items: [...points.values()] };
}

type CurrencyAggregate = {
  currency: string;
  payments: number;
  transactions: number;
  ledgerEntries: number;
  amountMinor: bigint;
};
type StatusAggregate = {
  status: string;
  payments: number;
  transactions: number;
  ledgerEntries: number;
  total: number;
};

export async function buildBreakdown(
  organizationIds: readonly string[],
  from?: string,
  to?: string,
) {
  const start = parseOptionalDay(from) ?? new Date(0);
  const end = parseOptionalDay(to);
  const basePeriod: Period | undefined =
    from !== undefined || to !== undefined
      ? { start, end: end ? new Date(end.getTime() + DAY_MS) : new Date(Date.now() + DAY_MS) }
      : undefined;

  if (organizationIds.length === 0) {
    return {
      byCurrency: [] as Array<{
        currency: string;
        payments: number;
        transactions: number;
        ledgerEntries: number;
        amountMinor: string;
      }>,
      byStatus: [] as StatusAggregate[],
      generatedAt: new Date().toISOString(),
    };
  }

  const [paymentCurrency, transactionCurrency, entryCurrency, paymentStatus, transactionStatus] =
    await Promise.all([
      db
        .select({
          key: payments.currency,
          value: count(),
          amount: sql<string>`coalesce(sum(${payments.amountMinor}), '0')`,
        })
        .from(payments)
        .where(
          and(
            inArray(payments.organizationId, organizationIds),
            inPeriod(payments.createdAt, basePeriod),
          ),
        )
        .groupBy(payments.currency),
      db
        .select({
          key: transactions.currency,
          value: count(),
          amount: sql<string>`coalesce(sum(${transactions.amountMinor}), '0')`,
        })
        .from(transactions)
        .where(
          and(
            inArray(transactions.organizationId, organizationIds),
            inPeriod(transactions.createdAt, basePeriod),
          ),
        )
        .groupBy(transactions.currency),
      db
        .select({
          key: ledgerEntries.currency,
          value: count(),
          amount: sql<string>`coalesce(sum(${ledgerEntries.amountMinor}), '0')`,
        })
        .from(ledgerEntries)
        .innerJoin(ledgerAccounts, eq(ledgerEntries.accountId, ledgerAccounts.id))
        .where(
          and(
            inArray(ledgerAccounts.organizationId, organizationIds),
            inPeriod(ledgerEntries.createdAt, basePeriod),
          ),
        )
        .groupBy(ledgerEntries.currency),
      db
        .select({ key: payments.status, value: count() })
        .from(payments)
        .where(
          and(
            inArray(payments.organizationId, organizationIds),
            inPeriod(payments.createdAt, basePeriod),
          ),
        )
        .groupBy(payments.status),
      db
        .select({ key: transactions.status, value: count() })
        .from(transactions)
        .where(
          and(
            inArray(transactions.organizationId, organizationIds),
            inPeriod(transactions.createdAt, basePeriod),
          ),
        )
        .groupBy(transactions.status),
    ]);

  const currencies = new Map<string, CurrencyAggregate>();
  function addCurrency(
    key: string,
    value: number,
    amount: string,
    source: keyof Omit<CurrencyAggregate, "currency" | "amountMinor">,
  ) {
    const row = currencies.get(key) ?? {
      currency: key,
      payments: 0,
      transactions: 0,
      ledgerEntries: 0,
      amountMinor: 0n,
    };
    row[source] = value;
    row.amountMinor += BigInt(amount);
    currencies.set(key, row);
  }
  for (const row of paymentCurrency) addCurrency(row.key, row.value, row.amount, "payments");
  for (const row of transactionCurrency)
    addCurrency(row.key, row.value, row.amount, "transactions");
  for (const row of entryCurrency) addCurrency(row.key, row.value, row.amount, "ledgerEntries");

  const statuses = new Map<string, StatusAggregate>();
  function addStatus(key: string, value: number, source: "payments" | "transactions") {
    const row = statuses.get(key) ?? {
      status: key,
      payments: 0,
      transactions: 0,
      ledgerEntries: 0,
      total: 0,
    };
    row[source] = value;
    row.total = row.payments + row.transactions + row.ledgerEntries;
    statuses.set(key, row);
  }
  for (const row of paymentStatus) addStatus(row.key, row.value, "payments");
  for (const row of transactionStatus) addStatus(row.key, row.value, "transactions");

  return {
    byCurrency: [...currencies.values()]
      .sort((a, b) => a.currency.localeCompare(b.currency))
      .map((row) => ({ ...row, amountMinor: row.amountMinor.toString() })),
    byStatus: [...statuses.values()].sort((a, b) => a.status.localeCompare(b.status)),
    generatedAt: new Date().toISOString(),
  };
}

function parseOptionalDay(value: string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  return new Date(`${value}T00:00:00.000Z`);
}
