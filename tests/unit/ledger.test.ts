import { describe, expect, test } from 'bun:test';
import { assertBalanced } from '@lab/ledger';

describe('double-entry invariant', () => {
  test('accepts equal debit and credit', () => {
    expect(() =>
      assertBalanced([
        { side: 'debit', amountMinor: 1250n },
        { side: 'credit', amountMinor: 1250n },
      ]),
    ).not.toThrow();
  });

  test('rejects unbalanced entries', () => {
    expect(() =>
      assertBalanced([
        { side: 'debit', amountMinor: 1250n },
        { side: 'credit', amountMinor: 1200n },
      ]),
    ).toThrow(/unbalanced/);
  });

  test('rejects unknown sides', () => {
    expect(() => assertBalanced([{ side: 'debit', amountMinor: 1n }, { side: 'fee', amountMinor: 1n }])).toThrow(
      /unsupported ledger side/,
    );
  });
});
