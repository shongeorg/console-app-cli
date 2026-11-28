import { test } from 'node:test';
import assert from 'node:assert';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadHistory,
  saveToHistory,
  clearHistory,
  getHistoryCount,
  getRecentHistory,
  searchHistory,
  getHistoryFile,
  MAX_HISTORY,
} from '../../src/utils/history.js';

test('history', async () => {
  let dir;
  let savedHistoryFile;

  test.before(() => {
    dir = mkdtempSync(join(tmpdir(), 'console-app-history-'));
    savedHistoryFile = process.env.CONSOLE_APP_HISTORY_FILE;
    process.env.CONSOLE_APP_HISTORY_FILE = join(dir, '.console-app-history');
  });

  test.after(() => {
    if (savedHistoryFile === undefined) {
      delete process.env.CONSOLE_APP_HISTORY_FILE;
    } else {
      process.env.CONSOLE_APP_HISTORY_FILE = savedHistoryFile;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function captureErrors(run) {
    const errors = [];
    const original = console.error;
    console.error = (...args) => errors.push(args.map(String).join(' '));
    try {
      return { result: run(), errors };
    } finally {
      console.error = original;
    }
  }

  function useHistoryFile(path, run) {
    const previous = process.env.CONSOLE_APP_HISTORY_FILE;
    process.env.CONSOLE_APP_HISTORY_FILE = path;
    try {
      return run();
    } finally {
      process.env.CONSOLE_APP_HISTORY_FILE = previous;
    }
  }

  await test('should return history file path', () => {
    const path = getHistoryFile();
    assert.strictEqual(path, join(dir, '.console-app-history'));
  });

  await test('should load empty history initially', () => {
    const history = loadHistory();
    assert.deepStrictEqual(history, []);
  });

  await test('should save to history', () => {
    const testCommand = `test_command_${Date.now()}`;
    assert.strictEqual(saveToHistory(testCommand), true);

    const history = loadHistory();
    const found = history.find(h => h === testCommand);
    assert.ok(found, 'Should find saved command');
  });

  await test('should not save empty commands', () => {
    const before = loadHistory().length;
    assert.strictEqual(saveToHistory(''), false);
    assert.strictEqual(saveToHistory('   '), false);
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
    assert.strictEqual(clearHistory(), true);
    assert.strictEqual(getHistoryCount(), 0, 'History should be cleared');

    saveToHistory('restored_command');
  });

  await test('should handle special characters', () => {
    const special = 'create {"title":"Test","content":"Hello World"}';
    saveToHistory(special);

    const history = loadHistory();
    const found = history.find(h => h.includes('create'));
    assert.ok(found, 'Should handle JSON in history');
  });

  await test('creates a missing history directory before saving', () => {
    const nested = join(dir, 'nested', 'deeper', 'history');

    useHistoryFile(nested, () => {
      assert.strictEqual(saveToHistory('nested_command'), true);
      assert.deepStrictEqual(loadHistory(), ['nested_command']);
    });
  });

  await test('keeps only the newest MAX_HISTORY entries', () => {
    writeFileSync(
      getHistoryFile(),
      `${Array.from({ length: MAX_HISTORY + 5 }, (_, i) => `old_${i}`).join('\n')}\n`,
    );

    assert.strictEqual(saveToHistory('newest'), true);

    const history = loadHistory();
    assert.strictEqual(history.length, MAX_HISTORY);
    assert.strictEqual(history[0], 'old_6');
    assert.strictEqual(history.at(-1), 'newest');
  });

  await test('quarantines invalid UTF-8 instead of overwriting it', () => {
    const original = Buffer.from([0xff, 0xfe, 0x41]);
    writeFileSync(getHistoryFile(), original);

    const backupsBefore = readdirSync(dir).filter(name => name.includes('.corrupt-')).length;
    const { errors } = captureErrors(() => loadHistory());
    const backupsAfter = readdirSync(dir).filter(name => name.includes('.corrupt-')).length;

    assert.ok(errors.some(e => /moved unreadable history/.test(e)));
    assert.strictEqual(backupsAfter, backupsBefore + 1);

    const backup = readdirSync(dir).find(name => name.includes('.corrupt-'));
    assert.deepStrictEqual(readFileSync(join(dir, backup)), original);

    assert.strictEqual(saveToHistory('after_corruption'), true);
    assert.deepStrictEqual(loadHistory(), ['after_corruption']);
  });

  await test('treats NUL bytes as malformed history', () => {
    writeFileSync(getHistoryFile(), Buffer.from('cmd\0more\n'));

    const { errors } = captureErrors(() => loadHistory());
    assert.ok(errors.some(e => /moved unreadable history/.test(e)));
    assert.deepStrictEqual(loadHistory(), []);
  });

  await test('reports unreadable history instead of failing silently', () => {
    const directory = join(dir, 'history-as-directory');
    mkdirSync(directory);

    useHistoryFile(directory, () => {
      const first = captureErrors(() => loadHistory());
      const second = captureErrors(() => loadHistory());

      assert.ok(first.errors.some(e => /History: cannot read history/.test(e)));
      assert.deepStrictEqual(second.result, []);
    });
  });

  await test('reports failed writes and clears instead of failing silently', () => {
    const blocker = join(dir, 'not-a-directory');
    writeFileSync(blocker, 'blocked');

    useHistoryFile(join(blocker, 'history'), () => {
      const save = captureErrors(() => saveToHistory('lost'));
      assert.strictEqual(save.result, false);
      assert.ok(save.errors.some(e => /History: cannot save history/.test(e)));
    });

    const directory = join(dir, 'clear-target');
    mkdirSync(directory);

    useHistoryFile(directory, () => {
      const clear = captureErrors(() => clearHistory());
      assert.strictEqual(clear.result, false);
      assert.ok(clear.errors.some(e => /History: cannot clear history/.test(e)));
    });
  });

  await test('leaves no temp files after a successful write', () => {
    assert.strictEqual(saveToHistory('atomic'), true);

    const temps = readdirSync(dir).filter(name => name.includes('.tmp-'));
    assert.deepStrictEqual(temps, []);
  });
});
