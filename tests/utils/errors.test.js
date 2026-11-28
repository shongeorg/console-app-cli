import { test } from 'node:test';
import assert from 'node:assert';
import { sanitizeErrorMessage, formatError, logDevDetails } from '../../src/utils/errors.js';

test('safe error messages', async () => {
  await test('redacts connection URLs with credentials', () => {
    const message = 'connect ECONNREFUSED postgresql://user:secret@localhost:5432/db';
    assert.strictEqual(
      sanitizeErrorMessage(new Error(message)),
      'connect ECONNREFUSED <connection URL redacted>',
    );
  });

  await test('redacts secret-like values', () => {
    const message = 'Invalid api_key=abc123 for user (password=hunter2)';
    assert.strictEqual(
      sanitizeErrorMessage(message),
      'Invalid api_key=<redacted> for user (password=<redacted>)',
    );
  });

  await test('uses only the first line and never exposes a stack', () => {
    const error = new Error('Database error\nStack trace line');
    assert.strictEqual(sanitizeErrorMessage(error), 'Database error');
  });

  await test('falls back to a generic message', () => {
    assert.strictEqual(sanitizeErrorMessage(null), 'Unknown error');
    assert.strictEqual(formatError(null, 'Error creating note'), 'Error creating note: Unknown error');
  });

  await test('development details are redacted and opt-in', () => {
    const originalEnv = process.env.NODE_ENV;
    const originalError = console.error;
    const lines = [];
    console.error = (...args) => lines.push(args.join(' '));

    try {
      delete process.env.NODE_ENV;
      logDevDetails(new Error('secret=abc'));
      assert.deepStrictEqual(lines, []);

      process.env.NODE_ENV = 'development';
      logDevDetails(new Error('password=abc'));
      assert.strictEqual(lines.length, 1);
      assert.match(lines[0], /password=<redacted>/);
      assert.doesNotMatch(lines[0], /abc/);
    } finally {
      console.error = originalError;
      if (originalEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalEnv;
    }
  });
});
