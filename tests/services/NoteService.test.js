import { test } from 'node:test';
import assert from 'node:assert';
import { NoteService } from '../../src/services/NoteService.js';
import { CategoryService } from '../../src/services/CategoryService.js';
import { disconnectPrisma } from '../../src/lib/prisma.js';

// Helper to create test data
async function createTestCategory() {
  const name = `Test Category ${Date.now()}`;
  return CategoryService.create(name);
}

async function createTestNote(categoryId) {
  return NoteService.create({
    title: `Test Note ${Date.now()}`,
    content: 'Test content',
    categoryId,
  });
}

test('NoteService', async () => {
  // Cleanup after all tests
  test.after(async () => {
    await disconnectPrisma();
  });

  await test('create - should create a note', async () => {
    const category = await createTestCategory();
    const note = await NoteService.create({
      title: 'Test Note',
      content: 'Test Content',
      categoryId: category.id,
    });

    assert.ok(note.id, 'Note should have an id');
    assert.strictEqual(note.title, 'Test Note');
    assert.strictEqual(note.content, 'Test Content');
    assert.strictEqual(note.archived, false);
    assert.ok(note.category, 'Should include category');

    // Cleanup
    await NoteService.delete(note.id);
    await CategoryService.delete(category.id);
  });

  await test('findAll - should return all notes', async () => {
    const category = await createTestCategory();
    const note1 = await createTestNote(category.id);
    const note2 = await createTestNote(category.id);

    const notes = await NoteService.findAll();

    assert.ok(notes.length >= 2, 'Should have at least 2 notes');
    
    // Cleanup
    await NoteService.delete(note1.id);
    await NoteService.delete(note2.id);
    await CategoryService.delete(category.id);
  });

  await test('findAll - should filter by categoryId', async () => {
    const category1 = await createTestCategory();
    const category2 = await createTestCategory();
    const note1 = await createTestNote(category1.id);
    const note2 = await createTestNote(category2.id);

    const notes = await NoteService.findAll({ categoryId: category1.id });

    assert.ok(notes.length >= 1);
    for (const note of notes) {
      assert.strictEqual(note.categoryId, category1.id);
    }

    // Cleanup
    await NoteService.delete(note1.id);
    await NoteService.delete(note2.id);
    await CategoryService.delete(category1.id);
    await CategoryService.delete(category2.id);
  });

  await test('findAll - should filter by archived status', async () => {
    const category = await createTestCategory();
    const note = await createTestNote(category.id);
    await NoteService.toggleArchive(note.id); // Archive it

    const archivedNotes = await NoteService.findAll({ archived: true });
    const activeNotes = await NoteService.findAll({ archived: false });

    const foundArchived = archivedNotes.find(n => n.id === note.id);
    const foundActive = activeNotes.find(n => n.id === note.id);

    assert.ok(foundArchived, 'Archived note should be found');
    assert.ok(!foundActive, 'Archived note should not be in active');

    // Cleanup
    await NoteService.delete(note.id);
    await CategoryService.delete(category.id);
  });

  await test('findAll - should search by title', async () => {
    const category = await createTestCategory();
    const note = await NoteService.create({
      title: 'Unique Search Test Title',
      content: 'Some content',
      categoryId: category.id,
    });

    const results = await NoteService.findAll({ search: 'Search Test' });
    const found = results.find(n => n.id === note.id);

    assert.ok(found, 'Should find note by title search');

    // Cleanup
    await NoteService.delete(note.id);
    await CategoryService.delete(category.id);
  });

  await test('findById - should find note by id', async () => {
    const category = await createTestCategory();
    const note = await createTestNote(category.id);

    const found = await NoteService.findById(note.id);

    assert.strictEqual(found.id, note.id);
    assert.ok(found.category, 'Should include category');

    // Cleanup
    await NoteService.delete(note.id);
    await CategoryService.delete(category.id);
  });

  await test('findById - should return null for non-existent', async () => {
    const found = await NoteService.findById(999999);
    assert.strictEqual(found, null);
  });

  await test('update - should update note', async () => {
    const category = await createTestCategory();
    const note = await createTestNote(category.id);

    const updated = await NoteService.update(note.id, {
      title: 'Updated Title',
      content: 'Updated Content',
    });

    assert.strictEqual(updated.title, 'Updated Title');
    assert.strictEqual(updated.content, 'Updated Content');

    // Cleanup
    await NoteService.delete(note.id);
    await CategoryService.delete(category.id);
  });

  await test('update - should return null for non-existent', async () => {
    const updated = await NoteService.update(999999, { title: 'Test' });
    assert.strictEqual(updated, null);
  });

  await test('update - should reject database constraint failures', async () => {
    const category = await createTestCategory();
    const note = await createTestNote(category.id);

    try {
      await assert.rejects(
        () => NoteService.update(note.id, { categoryId: 999999 }),
        (error) => error.code === 'P2003',
      );
    } finally {
      await NoteService.delete(note.id);
      await CategoryService.delete(category.id);
    }
  });

  await test('delete - should delete note', async () => {
    const category = await createTestCategory();
    const note = await createTestNote(category.id);

    const deleted = await NoteService.delete(note.id);
    assert.strictEqual(deleted, true);

    const found = await NoteService.findById(note.id);
    assert.strictEqual(found, null);

    // Cleanup
    await CategoryService.delete(category.id);
  });

  await test('delete - should return false for non-existent', async () => {
    const deleted = await NoteService.delete(999999);
    assert.strictEqual(deleted, false);
  });

  await test('toggleArchive - should toggle archived status', async () => {
    const category = await createTestCategory();
    const note = await createTestNote(category.id);

    // Initially not archived
    assert.strictEqual(note.archived, false);

    // Archive
    const archived = await NoteService.toggleArchive(note.id);
    assert.strictEqual(archived.archived, true);

    // Unarchive
    const unarchived = await NoteService.toggleArchive(note.id);
    assert.strictEqual(unarchived.archived, false);

    // Cleanup
    await NoteService.delete(note.id);
    await CategoryService.delete(category.id);
  });

  await test('toggleArchive - should return null for non-existent', async () => {
    const toggled = await NoteService.toggleArchive(999999);
    assert.strictEqual(toggled, null);
  });

  await test('getStats - should return statistics', async () => {
    const category = await createTestCategory();
    const note1 = await createTestNote(category.id);
    const note2 = await createTestNote(category.id);
    await NoteService.toggleArchive(note2.id);

    const stats = await NoteService.getStats();

    assert.ok(stats.total >= 2);
    assert.ok(stats.archived >= 1);
    assert.ok(stats.active >= 1);
    assert.strictEqual(stats.total, stats.archived + stats.active);
    assert.strictEqual(stats.byCategory[category.id], 2, 'Both notes count in their category');

    // Cleanup
    await NoteService.delete(note1.id);
    await NoteService.delete(note2.id);
    await CategoryService.delete(category.id);
  });
});
