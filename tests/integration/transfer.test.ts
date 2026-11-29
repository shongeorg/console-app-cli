import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { closeRedis, createAccount } from '@lab/accounts';
import { closeTransferSql, submitTransfer } from '@lab/transfers';
import { getPosting } from '@lab/ledger';
import { processEvent, queryWalletProjection } from '@lab/analytics';
import {
  closeDatabase,
  db,
  ensureDynamoTables,
  ledgerEntries,
  ledgerPostings,
  transferOutbox,
  transfers,
  wallets,
} from '@lab/database';

const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

async function balance(walletId: string): Promise<bigint> {
  const [row] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
  return row?.balanceMinor ?? 0n;
}

beforeAll(async () => {
  await ensureDynamoTables();
});

afterAll(async () => {
  await closeRedis();
  await closeTransferSql();
  await closeDatabase();
});

describe('transactional core', () => {
  test('duplicate idempotency keys do not create a second debit', async () => {
    const source = await createAccount(
      { customerId: `idem-a-${suffix}`, currency: 'USD', initialBalanceMinor: '500' },
      `idem-a-${suffix}`,
    );
    const destination = await createAccount(
      { customerId: `idem-b-${suffix}`, currency: 'USD', initialBalanceMinor: '0' },
      `idem-b-${suffix}`,
    );

    const request = {
      idempotencyKey: `idem-key-${suffix}`,
      sourceWalletId: source.wallet.id,
      destinationWalletId: destination.wallet.id,
      amountMinor: '100',
      currency: 'USD' as const,
    };
    const first = await submitTransfer(request);
    const second = await submitTransfer(request);

    expect(second.id).toBe(first.id);
    expect(second.state).toBe('posted');
    expect(await balance(source.wallet.id)).toBe(400n);
    expect(await balance(destination.wallet.id)).toBe(100n);

    const rows = await db
      .select()
      .from(transfers)
      .where(eq(transfers.idempotencyKey, request.idempotencyKey));
    expect(rows).toHaveLength(1);
  });

  test('concurrent duplicate idempotency keys post exactly one transfer', async () => {
    const source = await createAccount(
      { customerId: `idem-conc-a-${suffix}`, currency: 'USD', initialBalanceMinor: '1000' },
      `idem-conc-a-${suffix}`,
    );
    const destination = await createAccount(
      { customerId: `idem-conc-b-${suffix}`, currency: 'USD', initialBalanceMinor: '0' },
      `idem-conc-b-${suffix}`,
    );
    const idempotencyKey = `idem-conc-${suffix}`;
    const request = {
      idempotencyKey,
      sourceWalletId: source.wallet.id,
      destinationWalletId: destination.wallet.id,
      amountMinor: '100',
      currency: 'USD' as const,
    };

    const results = await Promise.all(
      Array.from({ length: 10 }, () => submitTransfer(request)),
    );
    expect(results.every((item) => item.state === 'posted')).toBe(true);
    expect(new Set(results.map((item) => item.id)).size).toBe(1);

    expect(await balance(source.wallet.id)).toBe(900n);
    expect(await balance(destination.wallet.id)).toBe(100n);

    const rows = await db
      .select()
      .from(transfers)
      .where(eq(transfers.idempotencyKey, idempotencyKey));
    expect(rows).toHaveLength(1);

    const postings = await db
      .select()
      .from(ledgerPostings)
      .where(eq(ledgerPostings.transferId, rows[0]!.id));
    const entries = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.transferId, rows[0]!.id));
    const outbox = await db
      .select()
      .from(transferOutbox)
      .where(eq(transferOutbox.aggregateId, rows[0]!.id));
    expect(postings).toHaveLength(1);
    expect(entries).toHaveLength(2);
    expect(entries.filter((entry) => entry.side === 'debit')).toHaveLength(1);
    expect(entries.filter((entry) => entry.side === 'credit')).toHaveLength(1);
    expect(outbox.filter((event) => event.eventType === 'transfer.posted.v1')).toHaveLength(1);
  });

  test('concurrent transfers keep the ledger balanced and balances non-negative', async () => {
    const source = await createAccount(
      { customerId: `conc-a-${suffix}`, currency: 'USD', initialBalanceMinor: '1000' },
      `conc-a-${suffix}`,
    );
    const destination = await createAccount(
      { customerId: `conc-b-${suffix}`, currency: 'USD', initialBalanceMinor: '0' },
      `conc-b-${suffix}`,
    );

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        submitTransfer({
          idempotencyKey: `conc-${suffix}-${index}`,
          sourceWalletId: source.wallet.id,
          destinationWalletId: destination.wallet.id,
          amountMinor: '100',
          currency: 'USD',
        }),
      ),
    );

    expect(results.every((item) => item.state === 'posted')).toBe(true);
    expect(await balance(source.wallet.id)).toBe(0n);
    expect(await balance(destination.wallet.id)).toBe(1000n);

    for (const result of results) {
      const posting = await getPosting(result.id);
      expect(posting.entries).toHaveLength(2);
      expect(posting.amountMinor).toBe('100');
    }
    const postings = await db
      .select()
      .from(ledgerPostings)
      .where(eq(ledgerPostings.currency, 'USD'));
    expect(postings.length).toBeGreaterThanOrEqual(10);
  });

  test('insufficient funds fails without posting a ledger entry', async () => {
    const source = await createAccount(
      { customerId: `fail-a-${suffix}`, currency: 'USD', initialBalanceMinor: '0' },
      `fail-a-${suffix}`,
    );
    const destination = await createAccount(
      { customerId: `fail-b-${suffix}`, currency: 'USD', initialBalanceMinor: '0' },
      `fail-b-${suffix}`,
    );

    const failed = await submitTransfer({
      idempotencyKey: `fail-${suffix}`,
      sourceWalletId: source.wallet.id,
      destinationWalletId: destination.wallet.id,
      amountMinor: '100',
      currency: 'USD',
    });

    expect(failed.state).toBe('failed');
    expect(failed.failureReason).toBe('insufficient funds');
    expect(await balance(source.wallet.id)).toBe(0n);
    const postings = await db
      .select()
      .from(ledgerPostings)
      .where(eq(ledgerPostings.transferId, failed.id));
    expect(postings).toHaveLength(0);
  });

  test('DynamoDB projection is idempotent under duplicate event delivery', async () => {
    const walletId = `wal_projection_${suffix}`;
    const occurredAt = new Date().toISOString();
    const event = {
      eventId: `evt_projection_${suffix}`,
      eventType: 'transfer.posted.v1' as const,
      version: 1 as const,
      occurredAt,
      correlationId: `corr_projection_${suffix}`,
      transferId: `trx_projection_${suffix}`,
      sourceWalletId: walletId,
      destinationWalletId: `wal_projection_dest_${suffix}`,
      amountMinor: '777',
      currency: 'USD' as const,
    };

    expect(await processEvent(event)).toBe('applied');
    expect(await processEvent(event)).toBe('duplicate');

    const items = await queryWalletProjection(walletId, { day: occurredAt.slice(0, 10) });
    expect(items).toHaveLength(1);
    expect(items[0]?.debitMinor).toBe(777);
    expect(items[0]?.eventCount).toBe(1);
  });
});
