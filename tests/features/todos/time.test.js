import { test } from 'node:test';
import assert from 'node:assert';
import {
  parseDuration,
  formatDuration,
  parseDueDate,
  formatDueDate,
} from '../../../src/features/todos/time.js';

test('todo time utilities', async () => {
  await test('parseDuration accepts minutes and hour/minute strings', () => {
    assert.strictEqual(parseDuration(45), 45);
    assert.strictEqual(parseDuration('90'), 90);
    assert.strictEqual(parseDuration('2h'), 120);
    assert.strictEqual(parseDuration('30m'), 30);
    assert.strictEqual(parseDuration('1h30m'), 90);
    assert.strictEqual(parseDuration(' 2H 15m '), 135);
  });

  await test('parseDuration rejects invalid and unsafe values', () => {
    for (const value of [0, -1, 1.5, '', 'abc', '1h30', 'h30m', '0h0m',
      String(Number.MAX_SAFE_INTEGER + 1), '9007199254740992m',
      '999999999999999999h', null, undefined, {}]) {
      assert.strictEqual(parseDuration(value), null, `should reject ${String(value)}`);
    }
  });

  await test('formatDuration renders compact durations', () => {
    assert.strictEqual(formatDuration(90), '1h30m');
    assert.strictEqual(formatDuration(120), '2h');
    assert.strictEqual(formatDuration(45), '45m');
    assert.strictEqual(formatDuration(null), '-');
  });

  await test('parseDueDate accepts strict calendar dates', () => {
    assert.strictEqual(parseDueDate('2026-12-01').toISOString(), '2026-12-01T00:00:00.000Z');
    assert.strictEqual(parseDueDate('2024-02-29').toISOString(), '2024-02-29T00:00:00.000Z');
    assert.strictEqual(
      parseDueDate('2026-12-01T10:30:00Z').toISOString(),
      '2026-12-01T10:30:00.000Z',
    );
    assert.strictEqual(
      parseDueDate('2026-12-01T10:30:00+02:00').toISOString(),
      '2026-12-01T08:30:00.000Z',
    );
  });

  await test('parseDueDate rejects normalized or malformed dates', () => {
    for (const value of [
      '2026-02-30',
      '2026-13-01',
      '2026-01-32',
      '2025-02-29',
      '2026-02-30T10:00:00Z',
      '2026-12-01T25:00:00Z',
      '2026-12-01T10:60:00Z',
      '2026-12-01T10:00:60Z',
      '2026-12-01 extra',
      'not-a-date',
      123,
      null,
      undefined,
    ]) {
      assert.strictEqual(parseDueDate(value), null, `should reject ${String(value)}`);
    }
  });

  await test('formatDueDate renders stored deadlines', () => {
    assert.strictEqual(
      formatDueDate(new Date('2026-12-01T10:30:00Z')),
      '2026-12-01 10:30Z',
    );
    assert.strictEqual(formatDueDate(null), '-');
  });
});
