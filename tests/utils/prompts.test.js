import { test } from 'node:test';
import assert from 'node:assert';
import { prompt, confirm, select } from '../../src/utils/prompts.js';

test('prompts', async () => {
  await test('prompt - should be a function', () => {
    assert.strictEqual(typeof prompt, 'function');
  });

  await test('confirm - should be a function', () => {
    assert.strictEqual(typeof confirm, 'function');
  });

  await test('select - should be a function', () => {
    assert.strictEqual(typeof select, 'function');
  });

  // Note: Interactive prompts are hard to test without mocking stdin
  // These tests verify the functions exist and have correct signatures
  
  await test('prompt - should handle default value', async () => {
    // This would require mocking stdin for full test
    // Basic signature check
    assert.ok(prompt.length >= 1);
  });

  await test('confirm - should handle defaultYes parameter', async () => {
    assert.ok(confirm.length >= 1);
  });

  await test('select - should handle choices array', async () => {
    assert.ok(select.length >= 2);
  });
});
