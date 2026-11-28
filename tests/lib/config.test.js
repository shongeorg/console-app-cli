import { test } from 'node:test';
import assert from 'node:assert';
import { 
  parseEnvContent, 
  loadEnv, 
  validateEnv, 
  getEnv, 
  getRequiredEnv,
  validateDatabaseUrl,
  applyEnv,
  initConfig 
} from '../../src/lib/config.js';

test('parseEnvContent', async () => {
  await test('should parse simple key-value pairs', () => {
    const content = 'FOO=bar\nBAZ=qux';
    const result = parseEnvContent(content);
    assert.deepStrictEqual(result, { FOO: 'bar', BAZ: 'qux' });
  });

  await test('should skip comments and empty lines', () => {
    const content = '# Comment\nFOO=bar\n\nBAZ=qux';
    const result = parseEnvContent(content);
    assert.deepStrictEqual(result, { FOO: 'bar', BAZ: 'qux' });
  });

  await test('should handle quoted values', () => {
    const content = 'FOO="bar"\nBAZ=\'qux\'';
    const result = parseEnvContent(content);
    assert.deepStrictEqual(result, { FOO: 'bar', BAZ: 'qux' });
  });

  await test('should handle values with equals signs', () => {
    const content = 'DATABASE_URL=postgresql://user:pass@host/db?opt=val';
    const result = parseEnvContent(content);
    assert.deepStrictEqual(result, { 
      DATABASE_URL: 'postgresql://user:pass@host/db?opt=val' 
    });
  });

  await test('should handle empty values', () => {
    const content = 'FOO=\nBAZ=qux';
    const result = parseEnvContent(content);
    assert.deepStrictEqual(result, { FOO: '', BAZ: 'qux' });
  });

  await test('should trim whitespace around keys and values', () => {
    const result = parseEnvContent('  FOO  =  bar  \n\tBAZ=qux\t');
    assert.deepStrictEqual(result, { FOO: 'bar', BAZ: 'qux' });
  });

  await test('should strip inline comments only from unquoted values', () => {
    const result = parseEnvContent('FOO=bar # note\nBAZ="hash # kept"\nQIX=tag#kept');
    assert.deepStrictEqual(result, {
      FOO: 'bar',
      BAZ: 'hash # kept',
      QIX: 'tag#kept',
    });
  });

  await test('should keep an inline comment out of quoted values', () => {
    assert.deepStrictEqual(
      parseEnvContent('FOO="bar" # note'),
      { FOO: 'bar' },
    );
  });

  await test('should accept an export prefix', () => {
    assert.deepStrictEqual(parseEnvContent('export FOO=bar'), { FOO: 'bar' });
  });

  await test('should skip malformed lines and empty keys', () => {
    const result = parseEnvContent('NO_SEPARATOR\n  = value\n=other\nFOO=bar');
    assert.deepStrictEqual(result, { FOO: 'bar' });
  });

  await test('should handle CRLF line endings', () => {
    assert.deepStrictEqual(
      parseEnvContent('FOO=bar\r\nBAZ=qux\r\n'),
      { FOO: 'bar', BAZ: 'qux' },
    );
  });
});

test('applyEnv', async () => {
  await test('fills missing values without overwriting existing ones', () => {
    const target = { EXISTING: 'external', EMPTY: '' };
    const result = applyEnv(
      { EXISTING: 'from-file', EMPTY: 'from-file', MISSING: 'from-file' },
      target,
    );

    assert.strictEqual(result, target);
    assert.deepStrictEqual(target, {
      EXISTING: 'external',
      EMPTY: '',
      MISSING: 'from-file',
    });
  });
});

test('getEnv', async () => {
  await test('should return value from env', () => {
    const env = { FOO: 'bar' };
    assert.strictEqual(getEnv('FOO', 'default', env), 'bar');
  });

  await test('should return fallback if key missing', () => {
    const env = {};
    assert.strictEqual(getEnv('FOO', 'default', env), 'default');
  });

  await test('should return undefined if no fallback', () => {
    const env = {};
    assert.strictEqual(getEnv('FOO', undefined, env), undefined);
  });
});

test('getRequiredEnv', async () => {
  await test('should return value if exists', () => {
    const env = { FOO: 'bar' };
    assert.strictEqual(getRequiredEnv('FOO', env), 'bar');
  });

  await test('should throw if missing', () => {
    const env = {};
    assert.throws(() => getRequiredEnv('FOO', env), /Required environment variable FOO is not set/);
  });
});

test('validateEnv', async () => {
  await test('should not throw if all required vars exist', () => {
    const env = { FOO: 'bar', BAZ: 'qux' };
    assert.doesNotThrow(() => validateEnv(['FOO', 'BAZ'], env));
  });

  await test('should throw with missing vars', () => {
    const env = { FOO: 'bar' };
    assert.throws(() => validateEnv(['FOO', 'BAZ'], env), /Missing required environment variables/);
  });

  await test('should not throw if no required vars', () => {
    const env = {};
    assert.doesNotThrow(() => validateEnv([], env));
  });
});

test('validateDatabaseUrl', async () => {
  await test('accepts postgresql and postgres URLs', () => {
    const postgres = validateDatabaseUrl('postgresql://user:pass@localhost:5432/db');
    const alias = validateDatabaseUrl('postgres://user:pass@localhost:5432/db');

    assert.strictEqual(postgres.hostname, 'localhost');
    assert.strictEqual(alias.protocol, 'postgres:');
  });

  await test('rejects missing or empty values', () => {
    assert.throws(() => validateDatabaseUrl(undefined), /DATABASE_URL is not set/);
    assert.throws(() => validateDatabaseUrl('   '), /DATABASE_URL is not set/);
  });

  await test('rejects malformed values without printing credentials', () => {
    assert.throws(
      () => validateDatabaseUrl('postgresql://user:supersecret@'),
      (error) => /DATABASE_URL is malformed/.test(error.message)
        && !error.message.includes('supersecret'),
    );
  });

  await test('rejects providers other than PostgreSQL', () => {
    assert.throws(
      () => validateDatabaseUrl('mysql://user:supersecret@localhost/db'),
      (error) => /postgresql provider/.test(error.message)
        && !error.message.includes('supersecret'),
    );
  });

  await test('requires a host and a database name', () => {
    assert.throws(
      () => validateDatabaseUrl('postgresql:///db'),
      /host and database name are required/,
    );
    assert.throws(
      () => validateDatabaseUrl('postgresql://localhost'),
      /host and database name are required/,
    );
  });
});

test('loadEnv', async () => {
  await test('should load .env from project root', () => {
    const env = loadEnv();
    assert.ok(typeof env === 'object');
  });
});

test('initConfig', async () => {
  await test('should load config with DATABASE_URL', () => {
    const config = initConfig();
    assert.ok(config.databaseUrl, 'databaseUrl should exist');
  });

  await test('keeps an externally supplied DATABASE_URL over the .env value', () => {
    const saved = process.env.DATABASE_URL;
    const external = 'postgresql://external:pass@localhost:5432/external_db';

    try {
      process.env.DATABASE_URL = external;
      assert.strictEqual(initConfig().databaseUrl, external);
    } finally {
      if (saved === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = saved;
      }
    }
  });
});
