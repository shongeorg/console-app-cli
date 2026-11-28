import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BaseCommand } from '../../src/commands/BaseCommand.js';
import { HistoryCommand } from '../../src/commands/HistoryCommand.js';
import { getInputController, setInputController } from '../../src/lib/input.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readSources(directory) {
  return readdirSync(directory)
    .filter(name => name.endsWith('.js'))
    .map(name => ({
      name,
      source: readFileSync(join(directory, name), 'utf8'),
    }));
}

async function captureOutput(run) {
  const lines = [];
  const originalLog = console.log;
  const originalError = console.error;

  console.log = (...args) => lines.push(args.map(String).join(' '));
  console.error = (...args) => lines.push(args.map(String).join(' '));

  try {
    return { result: await run(), lines };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

test('service and command boundaries', async () => {
  let dir;
  let savedHistoryFile;
  let savedController;

  test.before(() => {
    dir = mkdtempSync(join(tmpdir(), 'console-app-boundaries-'));
    savedHistoryFile = process.env.CONSOLE_APP_HISTORY_FILE;
    savedController = getInputController();
    process.env.CONSOLE_APP_HISTORY_FILE = join(dir, 'history');
    setInputController({ question: async () => 'y' });
  });

  test.after(() => {
    if (savedHistoryFile === undefined) {
      delete process.env.CONSOLE_APP_HISTORY_FILE;
    } else {
      process.env.CONSOLE_APP_HISTORY_FILE = savedHistoryFile;
    }
    setInputController(savedController);
    rmSync(dir, { recursive: true, force: true });
  });

  await test('commands never access Prisma directly', () => {
    for (const { name, source } of readSources(join(root, 'src', 'commands'))) {
      assert.doesNotMatch(
        source,
        /getPrisma|@prisma\/client|new PrismaClient/,
        `${name} must use services for database access`,
      );
    }
  });

  await test('services never do terminal output', () => {
    for (const { name, source } of readSources(join(root, 'src', 'services'))) {
      assert.doesNotMatch(source, /console\.(log|error|warn)\s*\(/, `${name} must not print`);
      assert.doesNotMatch(
        source,
        /from ['"][^'"]*utils\/(dd|table|prompts|completion)\.js['"]/,
        `${name} must not import terminal helpers`,
      );
      assert.doesNotMatch(source, /node:readline/, `${name} must not read input`);
    }
  });

  await test('BaseCommand does not expose a Prisma client', () => {
    const command = new BaseCommand();
    assert.ok(!('prisma' in command));
  });

  await test('HistoryCommand reports a failed clear instead of claiming success', async () => {
    const blocked = join(dir, 'history-as-directory');
    mkdirSync(blocked);
    process.env.CONSOLE_APP_HISTORY_FILE = blocked;

    try {
      const { lines } = await captureOutput(() => new HistoryCommand().execute('clear'));

      assert.ok(
        lines.some(line => /Could not clear history/.test(line)),
        lines.join('\n'),
      );
      assert.ok(
        !lines.some(line => /History cleared/.test(line)),
        lines.join('\n'),
      );
    } finally {
      process.env.CONSOLE_APP_HISTORY_FILE = join(dir, 'history');
    }
  });

  await test('HistoryCommand reports a successful clear', async () => {
    const { lines } = await captureOutput(() => new HistoryCommand().execute('clear'));

    assert.ok(
      lines.some(line => /History cleared/.test(line)),
      lines.join('\n'),
    );
  });
});
