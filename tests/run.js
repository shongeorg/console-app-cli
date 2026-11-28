import { run, after } from 'node:test';
import { glob } from 'node:fs/promises';
import { basename } from 'node:path';
import { loadEnv, validateDatabaseUrl } from '../src/lib/config.js';
import { disconnectPrisma } from '../src/lib/prisma.js';

/**
 * Simple test runner using node:test.
 *
 * Unit tests live anywhere under tests/ except tests/integration/.
 * Integration tests use a real PostgreSQL database and live in
 * tests/integration/. They never run against an arbitrary DATABASE_URL.
 */

const ANSI = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  bold: '\x1b[1m',
};

const SUITE_FLAGS = ['--unit', '--integration'];
const args = process.argv.slice(2);
const suite = args.find(arg => SUITE_FLAGS.includes(arg))?.slice(2) || 'all';
const requestedFiles = args.filter(arg => !SUITE_FLAGS.includes(arg));

function isIntegrationFile(file) {
  return file.replace(/\\/g, '/').startsWith('tests/integration/');
}

/**
 * Use the dedicated test database when integration tests are about to run.
 * The URL is validated first so a run can never target an unknown database.
 */
function configureTestDatabase(required) {
  const env = { ...loadEnv(), ...process.env };
  const testUrl = env.TEST_DATABASE_URL;

  if (!testUrl) {
    if (required) {
      throw new Error(
        'TEST_DATABASE_URL is required for integration tests. ' +
        'Point it at a dedicated local test database.',
      );
    }
    return;
  }

  let parsed;
  try {
    parsed = validateDatabaseUrl(testUrl);
  } catch (error) {
    throw new Error(error.message.replace(/^DATABASE_URL/, 'TEST_DATABASE_URL'));
  }

  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
    throw new Error('TEST_DATABASE_URL must point to a local database.');
  }

  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!dbName.toLowerCase().includes('test')) {
    throw new Error('TEST_DATABASE_URL must use a dedicated test database name.');
  }

  process.env.DATABASE_URL = testUrl;
}

const needsDatabase = requestedFiles.length > 0
  ? requestedFiles.some(isIntegrationFile)
  : suite !== 'unit';

configureTestDatabase(needsDatabase);

// One shared cleanup for every run: no test file owns the Prisma lifecycle.
after(async () => {
  await disconnectPrisma();
});

console.log(`${ANSI.bold}${ANSI.blue}Running ${suite} tests...${ANSI.reset}\n`);

async function collectFiles() {
  if (requestedFiles.length > 0) return requestedFiles;

  const files = [];
  for await (const match of glob('tests/**/*.test.js')) {
    const integration = isIntegrationFile(match);
    if (suite === 'unit' && integration) continue;
    if (suite === 'integration' && !integration) continue;
    files.push(match);
  }
  return files;
}

async function runTests() {
  const files = await collectFiles();

  if (files.length === 0) {
    console.log(`${ANSI.yellow}No test files found${ANSI.reset}`);
    return;
  }

  console.log(`${ANSI.bold}Test files:${ANSI.reset} ${files.length}\n`);

  for (const file of files) {
    try {
      await import(`../${file}`);
    } catch (error) {
      console.error(`${ANSI.red}✗ ${basename(file)}${ANSI.reset}`);
      console.error(`  Error: ${error.message}`);
    }
  }

  run();
}

runTests();
