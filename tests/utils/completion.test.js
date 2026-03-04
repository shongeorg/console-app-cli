import { test } from 'node:test';
import assert from 'node:assert';
import { 
  createCommandCompleter,
  enableSimpleCompletion
} from '../../src/utils/completion.js';

test('completion', async () => {
  await test('createCommandCompleter should return function', () => {
    const completer = createCommandCompleter(['help', 'exit']);
    assert.strictEqual(typeof completer, 'function');
  });

  await test('createCommandCompleter should find matches', () => {
    const commands = ['help', 'exit', 'notes', 'categories'];
    const completer = createCommandCompleter(commands);
    
    const [matches] = completer('he');
    assert.ok(matches.includes('help'));
    assert.strictEqual(matches.length, 1);
  });

  await test('createCommandCompleter should find multiple matches', () => {
    const commands = ['help', 'exit', 'notes', 'categories'];
    const completer = createCommandCompleter(commands);
    
    const [matches] = completer('');
    assert.ok(matches.length >= 4);
  });

  await test('createCommandCompleter should be case insensitive', () => {
    const commands = ['help', 'exit', 'Notes'];
    const completer = createCommandCompleter(commands);
    
    const [matches] = completer('HE');
    assert.ok(matches.includes('help'));
  });

  await test('createCommandCompleter should return all if no match', () => {
    const commands = ['help', 'exit'];
    const completer = createCommandCompleter(commands);
    
    const [matches] = completer('xyz123');
    assert.deepStrictEqual(matches, commands);
  });

  await test('enableSimpleCompletion should set completer', () => {
    const commands = ['help', 'exit'];
    const mockRL = { completer: null };
    
    enableSimpleCompletion(mockRL, commands);
    assert.strictEqual(typeof mockRL.completer, 'function');
  });
});
