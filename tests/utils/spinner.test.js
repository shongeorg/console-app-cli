import { test } from 'node:test';
import assert from 'node:assert';
import { Spinner, withSpinner } from '../../src/utils/spinner.js';

test('Spinner', async () => {
  await test('should create spinner instance', () => {
    const spinner = new Spinner();
    assert.ok(spinner instanceof Spinner);
    assert.strictEqual(spinner.isSpinning, false);
  });

  await test('should create spinner with custom message', () => {
    const spinner = new Spinner({ message: 'Custom...' });
    assert.strictEqual(spinner.message, 'Custom...');
  });

  await test('should start spinning', () => {
    const spinner = new Spinner();
    spinner.start();
    assert.strictEqual(spinner.isSpinning, true);
    spinner.stop();
  });

  await test('should stop spinning', () => {
    const spinner = new Spinner();
    spinner.start();
    spinner.stop();
    assert.strictEqual(spinner.isSpinning, false);
  });

  await test('should not start twice', () => {
    const spinner = new Spinner();
    spinner.start();
    const result = spinner.start();
    assert.strictEqual(result, spinner);
    assert.strictEqual(spinner.isSpinning, true);
    spinner.stop();
  });

  await test('should stop without error if not spinning', () => {
    const spinner = new Spinner();
    assert.doesNotThrow(() => spinner.stop());
  });

  await test('should succeed with message', () => {
    const spinner = new Spinner();
    spinner.start();
    assert.doesNotThrow(() => spinner.succeed('Done'));
  });

  await test('should fail with message', () => {
    const spinner = new Spinner();
    spinner.start();
    assert.doesNotThrow(() => spinner.fail('Failed'));
  });

  await test('should update message', () => {
    const spinner = new Spinner();
    spinner.update('New message');
    assert.strictEqual(spinner.message, 'New message');
  });

  await test('should return this for chaining', () => {
    const spinner = new Spinner();
    const result = spinner.start().update('Test').stop();
    assert.strictEqual(result, spinner);
  });
});

test('withSpinner', async () => {
  await test('should run async function successfully', async () => {
    const result = await withSpinner(
      async () => 'result',
      { success: 'Done' }
    );
    assert.strictEqual(result, 'result');
  });

  await test('should handle errors', async () => {
    await assert.rejects(
      async () => {
        await withSpinner(
          async () => { throw new Error('Test error'); },
          { error: 'Failed' }
        );
      },
      /Test error/
    );
  });
});
