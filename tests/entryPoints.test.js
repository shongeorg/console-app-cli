import { test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function runEntry(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], {
      cwd: root,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));

    child.stdin.end('exit\n');
  });
}

test('entry points', async () => {
  await test('package.json exposes one canonical startup', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

    assert.strictEqual(pkg.main, 'index.js');
    assert.match(pkg.scripts.start, /src\/index\.js/);
    assert.match(pkg.scripts.dev, /src\/index\.js/);
  });

  await test('root index.js is a thin compatibility wrapper', () => {
    const source = readFileSync(join(root, 'index.js'), 'utf8');

    assert.match(source, /import\s+['"]\.\/src\/index\.js['"]/);
    assert.doesNotMatch(source, /PrismaClient/);
    assert.doesNotMatch(source, /createInterface/);
    assert.doesNotMatch(source, /rl\.on\(/);
  });

  await test('node index.js starts the canonical CLI and exits cleanly', async () => {
    const result = await runEntry(join(root, 'index.js'));

    assert.strictEqual(result.code, 0, `stderr: ${result.stderr}`);
    assert.match(result.stdout, /Welcome to Notes CLI/);
    assert.match(result.stdout, /Bye!/);
  });

  await test('node src/index.js still works directly', async () => {
    const result = await runEntry(join(root, 'src', 'index.js'));

    assert.strictEqual(result.code, 0, `stderr: ${result.stderr}`);
    assert.match(result.stdout, /Welcome to Notes CLI/);
    assert.match(result.stdout, /Bye!/);
  });
});
