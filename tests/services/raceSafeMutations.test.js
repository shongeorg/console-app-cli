import { test } from 'node:test';
import assert from 'node:assert';
import { Prisma } from '@prisma/client';
import { NoteService } from '../../src/services/NoteService.js';
import { CategoryService } from '../../src/services/CategoryService.js';
import { getPrisma } from '../../src/lib/prisma.js';

function knownError(code) {
  return new Prisma.PrismaClientKnownRequestError(`mock ${code}`, {
    code,
    clientVersion: 'test',
  });
}

function stub(target, key, replacement) {
  const original = target[key];
  target[key] = replacement;
  return () => {
    target[key] = original;
  };
}

test('race-safe service mutations', async () => {
  await test('NoteService.update uses one mutation and maps P2025 to null', async () => {
    const { note } = getPrisma();
    let updates = 0;
    const restoreUpdate = stub(note, 'update', async () => {
      updates += 1;
      throw knownError('P2025');
    });
    const restoreFind = stub(note, 'findFirst', () => {
      throw new Error('pre-check should not run');
    });

    try {
      const result = await NoteService.update(42, { title: 'Later' });
      assert.strictEqual(result, null);
      assert.strictEqual(updates, 1);
    } finally {
      restoreUpdate();
      restoreFind();
    }
  });

  await test('NoteService.delete uses one mutation and maps P2025 to false', async () => {
    const { note } = getPrisma();
    let deletes = 0;
    const restoreDelete = stub(note, 'delete', async () => {
      deletes += 1;
      throw knownError('P2025');
    });
    const restoreFind = stub(note, 'findFirst', () => {
      throw new Error('pre-check should not run');
    });

    try {
      const result = await NoteService.delete(42);
      assert.strictEqual(result, false);
      assert.strictEqual(deletes, 1);
    } finally {
      restoreDelete();
      restoreFind();
    }
  });

  await test('CategoryService.update uses one mutation and maps P2025 to null', async () => {
    const { category } = getPrisma();
    let updates = 0;
    const restoreUpdate = stub(category, 'update', async () => {
      updates += 1;
      throw knownError('P2025');
    });
    const restoreFind = stub(category, 'findFirst', () => {
      throw new Error('pre-check should not run');
    });

    try {
      const result = await CategoryService.update(42, 'Later');
      assert.strictEqual(result, null);
      assert.strictEqual(updates, 1);
    } finally {
      restoreUpdate();
      restoreFind();
    }
  });

  await test('CategoryService.delete relies on the foreign key for notes', async () => {
    const prisma = getPrisma();
    let deletes = 0;
    const restoreDelete = stub(prisma.category, 'delete', async () => {
      deletes += 1;
      throw knownError('P2003');
    });
    const restoreFind = stub(prisma.category, 'findFirst', () => {
      throw new Error('pre-check should not run');
    });

    try {
      await assert.rejects(
        () => CategoryService.delete(42),
        /Cannot delete category with notes/,
      );
      assert.strictEqual(deletes, 1);
    } finally {
      restoreDelete();
      restoreFind();
    }
  });

  await test('NoteService.toggleArchive toggles atomically without a read', async () => {
    const prisma = getPrisma();
    let sql = '';
    let toggledId = null;
    let categoryId = null;

    const restoreQuery = stub(prisma, '$queryRaw', (strings, ...values) => {
      sql = strings.join('');
      [toggledId] = values;
      return [{
        id: 7,
        title: 'Note',
        content: 'Text',
        archived: true,
        categoryId: 3,
      }];
    });
    const restoreCategory = stub(prisma.category, 'findUnique', async ({ where }) => {
      categoryId = where.id;
      return { id: 3, name: 'Category' };
    });
    const restoreFind = stub(prisma.note, 'findFirst', () => {
      throw new Error('pre-check should not run');
    });

    try {
      const result = await NoteService.toggleArchive(7);

      assert.match(sql, /NOT "archived"/);
      assert.strictEqual(toggledId, 7);
      assert.strictEqual(categoryId, 3);
      assert.strictEqual(result.archived, true);
      assert.deepStrictEqual(result.category, { id: 3, name: 'Category' });
    } finally {
      restoreQuery();
      restoreCategory();
      restoreFind();
    }
  });
});
