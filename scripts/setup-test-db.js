import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../src/lib/config.js';

/**
 * Creates the dedicated test database (if missing) and applies migrations to it.
 * The target is validated before any database operation so tests can never be
 * pointed at a production or unknown database.
 */

const env = { ...loadEnv(), ...process.env };
const testUrl = env.TEST_DATABASE_URL;

if (!testUrl) {
  throw new Error('TEST_DATABASE_URL is not set. Add it to .env (see .env.example).');
}

let parsed;
try {
  parsed = new URL(testUrl);
} catch {
  throw new Error('TEST_DATABASE_URL is malformed.');
}

if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
  throw new Error('TEST_DATABASE_URL must point to a local database.');
}

const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
if (!/^[A-Za-z0-9_]+$/.test(dbName) || !dbName.toLowerCase().includes('test')) {
  throw new Error('TEST_DATABASE_URL must use a dedicated test database name.');
}

const user = env.POSTGRES_USER || parsed.username || 'postgres';
const sql = `SELECT 'CREATE DATABASE "${dbName}"' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${dbName}')\\gexec\n`;

const create = spawnSync(
  'docker',
  ['compose', 'exec', '-T', 'db', 'psql', '-U', user, '-d', 'postgres'],
  { input: sql, encoding: 'utf8', env },
);

if (create.error) throw create.error;
if (create.status !== 0) {
  throw new Error(`Failed to prepare the test database: ${create.stderr?.trim() || create.stdout?.trim()}`);
}

const prismaCli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));
const migrate = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
  stdio: 'inherit',
  env: { ...env, DATABASE_URL: testUrl },
});

if (migrate.error) throw migrate.error;
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

console.log('Test database is ready.');
