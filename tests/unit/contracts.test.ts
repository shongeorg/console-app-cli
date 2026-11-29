import { describe, expect, test } from 'bun:test';
import {
  accountCreatedEventSchema,
  createTransferRequestSchema,
  domainEventSchema,
  eventPartitionKey,
  loadSetupSchema,
  parseDomainEvent,
  transferPostedEventSchema,
} from '@lab/contracts';
import { ZodError } from 'zod';

const base = {
  eventId: 'evt_1',
  version: 1 as const,
  occurredAt: '2026-11-29T10:00:00.000Z',
  correlationId: 'corr_1',
};

describe('contracts', () => {
  test('accepts a versioned transfer event and derives a stable partition key', () => {
    const event = transferPostedEventSchema.parse({
      ...base,
      eventType: 'transfer.posted.v1',
      transferId: 'trx_1',
      sourceWalletId: 'wal_1',
      destinationWalletId: 'wal_2',
      amountMinor: '100',
      currency: 'USD',
    });
    expect(parseDomainEvent(event)).toEqual(event);
    expect(eventPartitionKey(event)).toBe('trx_1');
  });

  test('rejects unknown event types', () => {
    expect(() => domainEventSchema.parse({ ...base, eventType: 'unknown.v1' })).toThrow(ZodError);
  });

  test('rejects zero and decimal transfer amounts', () => {
    for (const amountMinor of ['0', '1.5', '-10']) {
      expect(() =>
        createTransferRequestSchema.parse({
          sourceWalletId: 'wal_1',
          destinationWalletId: 'wal_2',
          amountMinor,
          currency: 'USD',
        }),
      ).toThrow(ZodError);
    }
  });

  test('load setup has bounded deterministic defaults', () => {
    expect(loadSetupSchema.parse({})).toEqual({
      wallets: 200,
      seed: 20261129,
      openingBalanceMinor: '1000000000000',
    });
    expect(loadSetupSchema.parse({ wallets: 5000 }).wallets).toBe(5000);
    expect(() => loadSetupSchema.parse({ wallets: 10001 })).toThrow(ZodError);
  });

  test('account events use the account as partition key', () => {
    const event = accountCreatedEventSchema.parse({
      ...base,
      eventType: 'account.created.v1',
      accountId: 'acct_1',
      walletId: 'wal_1',
      currency: 'EUR',
    });
    expect(eventPartitionKey(event)).toBe('acct_1');
  });
});
