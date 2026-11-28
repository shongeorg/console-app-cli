import { test } from 'node:test';
import assert from 'node:assert';
import { CreateNoteCommand } from '../../src/commands/CreateNoteCommand.js';
import { NoteService } from '../../src/services/NoteService.js';
import { CategoryService } from '../../src/services/CategoryService.js';

/**
 * Regression tests for required-field handling in CreateNoteCommand.
 * Services are stubbed only for the duration of each test so other test files
 * (which share the same process) keep using the real implementations.
 */

async function execute(noteData, { category } = {}) {
  const savedFindById = CategoryService.findById;
  const savedCreate = NoteService.create;
  const createdNotes = [];

  CategoryService.findById = category || (async (id) => ({ id, name: 'Stub category' }));
  NoteService.create = async (data) => {
    createdNotes.push(data);
    return { id: 42, ...data };
  };

  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.map(String).join(' '));

  try {
    await new CreateNoteCommand().execute(noteData);
  } finally {
    console.log = originalLog;
    CategoryService.findById = savedFindById;
    NoteService.create = savedCreate;
  }

  return { output: lines.join('\n'), createdNotes };
}

test('CreateNoteCommand required fields', async () => {
  await test('reports a missing title without creating a note', async () => {
    let result;
    await assert.doesNotReject(async () => {
      result = await execute(JSON.stringify({ content: 'text', categoryId: 1 }));
    });

    assert.match(result.output, /Missing required fields: title/);
    assert.strictEqual(result.createdNotes.length, 0);
  });

  await test('reports missing content without creating a note', async () => {
    let result;
    await assert.doesNotReject(async () => {
      result = await execute(JSON.stringify({ title: 'Title', categoryId: 1 }));
    });

    assert.match(result.output, /Missing required fields: content/);
    assert.strictEqual(result.createdNotes.length, 0);
  });

  await test('reports a missing categoryId without creating a note', async () => {
    let result;
    await assert.doesNotReject(async () => {
      result = await execute(JSON.stringify({ title: 'Title', content: 'text' }));
    });

    assert.match(result.output, /Missing required fields: categoryId/);
    assert.strictEqual(result.createdNotes.length, 0);
  });

  await test('rejects a non-numeric categoryId without creating a note', async () => {
    let result;
    await assert.doesNotReject(async () => {
      result = await execute(
        JSON.stringify({ title: 'Title', content: 'text', categoryId: 'abc' }),
      );
    });

    assert.match(result.output, /categoryId must be a valid number/);
    assert.strictEqual(result.createdNotes.length, 0);
  });

  await test('does not create a note when the category does not exist', async () => {
    let result;
    await assert.doesNotReject(async () => {
      result = await execute(
        JSON.stringify({ title: 'Title', content: 'text', categoryId: 999 }),
        { category: async () => null },
      );
    });

    assert.match(result.output, /Category with ID 999 not found/);
    assert.strictEqual(result.createdNotes.length, 0);
  });

  await test('creates a note with valid required fields', async () => {
    let result;
    await assert.doesNotReject(async () => {
      result = await execute(
        JSON.stringify({ title: 'Title', content: 'text', categoryId: '1' }),
      );
    });

    assert.strictEqual(result.createdNotes.length, 1);
    assert.deepStrictEqual(result.createdNotes[0], {
      title: 'Title',
      content: 'text',
      categoryId: 1,
    });
    assert.match(result.output, /Created note #42/);
  });
});
