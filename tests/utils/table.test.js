import { test } from 'node:test';
import assert from 'node:assert';
import { table, printTable, list } from '../../src/utils/table.js';

test('table', async () => {
  await test('should render empty data message', () => {
    const result = table([]);
    assert.strictEqual(result, 'No data to display');
  });

  await test('should render array of objects', () => {
    const data = [
      { name: 'John', age: 30 },
      { name: 'Jane', age: 25 },
    ];
    const result = table(data);
    
    assert.ok(result.includes('name'), 'Should include column name');
    assert.ok(result.includes('age'), 'Should include column age');
    assert.ok(result.includes('John'), 'Should include John');
    assert.ok(result.includes('Jane'), 'Should include Jane');
    assert.ok(result.includes('│'), 'Should have vertical borders');
    assert.ok(result.includes('─'), 'Should have horizontal borders');
  });

  await test('should render with custom columns', () => {
    const data = [
      { name: 'John', age: 30, city: 'NYC' },
    ];
    const result = table(data, { columns: ['name', 'city'] });
    
    assert.ok(result.includes('name'));
    assert.ok(result.includes('city'));
    assert.ok(!result.includes('age'));
  });

  await test('should render simple array', () => {
    const data = ['apple', 'banana', 'cherry'];
    const result = table(data);
    
    assert.ok(result.includes('apple'));
    assert.ok(result.includes('banana'));
  });

  await test('should handle long values', () => {
    const data = [
      { name: 'John', description: 'A very long description that should expand the column width' },
    ];
    const result = table(data);
    
    assert.ok(result.includes('description'));
  });

  await test('should handle ANSI codes in content', () => {
    const data = [
      { name: '\x1b[32mGreen\x1b[0m', value: 1 },
    ];
    const result = table(data);
    
    assert.ok(result.includes('Green'));
  });
});

test('list', async () => {
  await test('should render key-value pairs', () => {
    const obj = { name: 'John', age: 30 };
    const result = list(obj);
    
    assert.ok(result.includes('name'));
    assert.ok(result.includes('John'));
    assert.ok(result.includes('age'));
    assert.ok(result.includes('30'));
  });

  await test('should render with title', () => {
    const obj = { key: 'value' };
    const result = list(obj, 'My Title');
    
    assert.ok(result.includes('My Title'));
  });

  await test('should handle empty object', () => {
    const result = list({});
    assert.ok(result.includes('No data') || result.length > 0);
  });

  await test('should handle non-object', () => {
    assert.strictEqual(list(null), 'No data');
    assert.strictEqual(list(undefined), 'No data');
    assert.strictEqual(list('string'), 'No data');
  });
});

test('printTable', async () => {
  await test('should not throw on empty data', () => {
    assert.doesNotThrow(() => printTable([]));
  });

  await test('should log to console', () => {
    const data = [{ name: 'Test' }];
    assert.doesNotThrow(() => printTable(data));
  });
});
