import { test } from 'node:test';
import assert from 'node:assert';
import { 
  loadHistory, 
  saveToHistory, 
  clearHistory, 
  getHistoryCount, 
  getRecentHistory,
  searchHistory,
  getHistoryFile
} from '../../src/utils/history.js';

test('history', async () => {
  await test('should return history file path', () => {
    const path = getHistoryFile();
    assert.ok(typeof path === 'string');
    assert.ok(path.includes('.console-app-history'));
  });

  await test('should load empty history initially', () => {
    const history = loadHistory();
    assert.ok(Array.isArray(history));
  });

  await test('should save to history', () => {
    const testCommand = `test_command_${Date.now()}`;
    saveToHistory(testCommand);
    
    const history = loadHistory();
    const found = history.find(h => h === testCommand);
    assert.ok(found, 'Should find saved command');
  });

  await test('should not save empty commands', () => {
    const before = loadHistory().length;
    saveToHistory('');
    saveToHistory('   ');
    const after = loadHistory().length;
    
    assert.strictEqual(before, after, 'Empty commands should not be saved');
  });

  await test('should get history count', () => {
    const count = getHistoryCount();
    assert.ok(typeof count === 'number');
    assert.ok(count >= 0);
  });

  await test('should get recent history', () => {
    const recent = getRecentHistory(5);
    assert.ok(Array.isArray(recent));
    assert.ok(recent.length <= 5);
  });

  await test('should search history', () => {
    const testCommand = `search_test_${Date.now()}`;
    saveToHistory(testCommand);
    
    const results = searchHistory('search_test');
    assert.ok(results.length > 0, 'Should find matching command');
    
    const emptyResults = searchHistory('nonexistent_xyz_123');
    assert.ok(emptyResults.length === 0, 'Should not find non-matching command');
  });

  await test('should clear history', () => {
    const before = getHistoryCount();
    clearHistory();
    const after = getHistoryCount();
    
    assert.strictEqual(after, 0, 'History should be cleared');
    
    // Restore some history for other tests
    saveToHistory('restored_command');
  });

  await test('should handle special characters', () => {
    const special = 'create {"title":"Test","content":"Hello World"}';
    saveToHistory(special);
    
    const history = loadHistory();
    const found = history.find(h => h.includes('create'));
    assert.ok(found, 'Should handle JSON in history');
  });
});
