import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const runner = join(root, 'tests', 'run.js');

function runRunner(args, env) {
  return spawnSync(process.execPath, [runner, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('test runner protects the database', async () => {
  await test('rejects a remote TEST_DATABASE_URL for integration tests', () => {
    const result = runRunner(['--integration'], {
      TEST_DATABASE_URL: 'postgresql://user:secret@prod.example.com:5432/consoleapp_test?schema=public',
    });

    assert.notStrictEqual(result.status, 0);
    assert.match(result.stderr, /TEST_DATABASE_URL must point to a local database/);
    assert.doesNotMatch(result.stdout, /▶ CategoryService/);
  });

  await test('rejects a non-test database name for integration tests', () => {
    const result = runRunner(['--integration'], {
      TEST_DATABASE_URL: 'postgresql://user:secret@localhost:5432/consoleapp_dev?schema=public',
    });

    assert.notStrictEqual(result.status, 0);
    assert.match(result.stderr, /TEST_DATABASE_URL must use a dedicated test database name/);
    assert.doesNotMatch(result.stdout, /▶ CategoryService/);
  });

  await test('redacts credentials when the URL is malformed', () => {
    const result = runRunner(['--integration'], {
      TEST_DATABASE_URL: 'not-a-url-with-password=supersecret',
    });

    assert.notStrictEqual(result.status, 0);
    assert.doesNotMatch(result.stderr, /supersecret/);
  });
});
