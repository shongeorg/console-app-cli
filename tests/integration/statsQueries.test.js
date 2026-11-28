import { test } from 'node:test';
import assert from 'node:assert';
import { NoteService } from '../../src/services/NoteService.js';
import { getPrisma } from '../../src/lib/prisma.js';

function stub(target, key, replacement) {
  const original = target[key];
  target[key] = replacement;
  return () => {
    target[key] = original;
  };
}

async function withStatsMocks({ total, archived, grouped }, run) {
  const { note } = getPrisma();
  const countCalls = [];
  let groupArgs = null;

  const restoreCount = stub(note, 'count', async (args) => {
    countCalls.push(args);
    return countCalls.length === 1 ? total : archived;
  });
  const restoreGroupBy = stub(note, 'groupBy', async (args) => {
    groupArgs = args;
    return grouped;
  });
  const restoreFindMany = stub(note, 'findMany', () => {
    throw new Error('findMany should not be used for statistics');
  });

  try {
    const result = await run();
    return { result, countCalls, groupArgs };
  } finally {
    restoreCount();
    restoreGroupBy();
    restoreFindMany();
  }
}

test('statistics use server-side counts', async () => {
  await test('counts notes and groups by category without loading rows', async () => {
    const { result, countCalls, groupArgs } = await withStatsMocks(
      {
        total: 5,
        archived: 2,
        grouped: [
          { categoryId: 1, _count: { _all: 3 } },
          { categoryId: 2, _count: { _all: 2 } },
        ],
      },
      () => NoteService.getStats(),
    );

    assert.deepStrictEqual(result, {
      total: 5,
      archived: 2,
      active: 3,
      byCategory: { 1: 3, 2: 2 },
    });
    assert.deepStrictEqual(countCalls, [undefined, { where: { archived: true } }]);
    assert.deepStrictEqual(groupArgs, {
      by: ['categoryId'],
      _count: { _all: true },
    });
  });

  await test('returns empty statistics for an empty database', async () => {
    const { result } = await withStatsMocks(
      { total: 0, archived: 0, grouped: [] },
      () => NoteService.getStats(),
    );

    assert.deepStrictEqual(result, {
      total: 0,
      archived: 0,
      active: 0,
      byCategory: {},
    });
  });
});
