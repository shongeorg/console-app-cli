import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { getPrisma, disconnectPrisma, connectPrisma } from '../../src/lib/prisma.js';

test('Prisma singleton', async () => {
  await test('should return the same instance on multiple calls', () => {
    const instance1 = getPrisma();
    const instance2 = getPrisma();
    assert.strictEqual(instance1, instance2, 'Prisma instances should be the same');
  });

  await test('should have PrismaClient methods', () => {
    const prisma = getPrisma();
    assert.strictEqual(typeof prisma.$connect, 'function', '$connect should be a function');
    assert.strictEqual(typeof prisma.$disconnect, 'function', '$disconnect should be a function');
    assert.strictEqual(typeof prisma.note, 'object', 'note model should exist');
    assert.strictEqual(typeof prisma.category, 'object', 'category model should exist');
  });

  await test('should disconnect without errors', async () => {
    await disconnectPrisma();
    // If we reach here without error, test passes
    assert.ok(true, 'disconnect should not throw');
  });

  await test('should reconnect after disconnect', async () => {
    const prisma = getPrisma();
    await connectPrisma();
    assert.ok(prisma, 'should be able to reconnect');
    await disconnectPrisma();
  });

  await test('concurrent disconnects share one operation', async () => {
    const prisma = getPrisma();
    const originalDisconnect = prisma.$disconnect;
    let calls = 0;

    prisma.$disconnect = async () => {
      calls += 1;
      await new Promise((resolve) => setImmediate(resolve));
    };

    try {
      await Promise.all([disconnectPrisma(), disconnectPrisma(), disconnectPrisma()]);
      await disconnectPrisma();
      assert.strictEqual(calls, 1);
    } finally {
      prisma.$disconnect = originalDisconnect;
    }
  });

  await test('does not register process lifecycle handlers', () => {
    const moduleUrl = new URL('../../src/lib/prisma.js', import.meta.url).href;
    const script = `
      await import(${JSON.stringify(moduleUrl)});
      console.log(JSON.stringify({
        exit: process.listenerCount('exit'),
        SIGINT: process.listenerCount('SIGINT'),
        SIGTERM: process.listenerCount('SIGTERM'),
        uncaughtException: process.listenerCount('uncaughtException'),
      }));
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
    });

    assert.strictEqual(result.status, 0, result.stderr);
    assert.deepStrictEqual(JSON.parse(result.stdout.trim()), {
      exit: 0,
      SIGINT: 0,
      SIGTERM: 0,
      uncaughtException: 0,
    });
  });
});
