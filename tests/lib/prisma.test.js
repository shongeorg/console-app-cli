import { test } from 'node:test';
import assert from 'node:assert';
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
});
