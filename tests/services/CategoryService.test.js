import { test } from 'node:test';
import assert from 'node:assert';
import { CategoryService } from '../../src/services/CategoryService.js';
import { NoteService } from '../../src/services/NoteService.js';
import { disconnectPrisma } from '../../src/lib/prisma.js';

test('CategoryService', async () => {
  // Cleanup after all tests
  test.after(async () => {
    await disconnectPrisma();
  });

  await test('create - should create a category', async () => {
    const name = `Test Category ${Date.now()}`;
    const category = await CategoryService.create(name);

    assert.ok(category.id, 'Category should have an id');
    assert.strictEqual(category.name, name);

    // Cleanup
    await CategoryService.delete(category.id);
  });

  await test('findAll - should return all categories', async () => {
    const name = `Test Category ${Date.now()}`;
    const category = await CategoryService.create(name);

    const categories = await CategoryService.findAll();

    assert.ok(categories.length >= 1);
    const found = categories.find(c => c.id === category.id);
    assert.ok(found, 'Should find created category');

    // Cleanup
    await CategoryService.delete(category.id);
  });

  await test('findById - should find category by id', async () => {
    const name = `Test Category ${Date.now()}`;
    const category = await CategoryService.create(name);

    const found = await CategoryService.findById(category.id);

    assert.strictEqual(found.id, category.id);
    assert.strictEqual(found.name, name);

    // Cleanup
    await CategoryService.delete(category.id);
  });

  await test('findById - should return null for non-existent', async () => {
    const found = await CategoryService.findById(999999);
    assert.strictEqual(found, null);
  });

  await test('findById - should include notes when requested', async () => {
    const category = await CategoryService.create(`Test ${Date.now()}`);
    await NoteService.create({
      title: 'Test Note',
      content: 'Content',
      categoryId: category.id,
    });

    const found = await CategoryService.findById(category.id, true);

    assert.ok(Array.isArray(found.notes), 'Should include notes array');
    assert.ok(found.notes.length >= 1, 'Should have at least 1 note');

    // Cleanup
    await NoteService.delete(found.notes[0].id);
    await CategoryService.delete(category.id);
  });

  await test('update - should update category', async () => {
    const category = await CategoryService.create(`Test ${Date.now()}`);
    const newName = `Updated ${Date.now()}`;

    const updated = await CategoryService.update(category.id, newName);

    assert.strictEqual(updated.name, newName);

    // Cleanup
    await CategoryService.delete(category.id);
  });

  await test('update - should return null for non-existent', async () => {
    const updated = await CategoryService.update(999999, 'Test');
    assert.strictEqual(updated, null);
  });

  await test('delete - should delete category', async () => {
    const category = await CategoryService.create(`Test ${Date.now()}`);

    const deleted = await CategoryService.delete(category.id);
    assert.strictEqual(deleted, true);

    const found = await CategoryService.findById(category.id);
    assert.strictEqual(found, null);
  });

  await test('delete - should return false for non-existent', async () => {
    const deleted = await CategoryService.delete(999999);
    assert.strictEqual(deleted, false);
  });

  await test('delete - should throw if category has notes', async () => {
    const category = await CategoryService.create(`Test ${Date.now()}`);
    await NoteService.create({
      title: 'Test Note',
      content: 'Content',
      categoryId: category.id,
    });

    await assert.rejects(
      () => CategoryService.delete(category.id),
      /Cannot delete category with notes/
    );

    // Cleanup
    const notes = await NoteService.findAll({ categoryId: category.id });
    for (const note of notes) {
      await NoteService.delete(note.id);
    }
    await CategoryService.delete(category.id);
  });

  await test('getWithNotesCount - should return categories with notes count', async () => {
    const category = await CategoryService.create(`Test ${Date.now()}`);
    await NoteService.create({
      title: 'Test Note 1',
      content: 'Content',
      categoryId: category.id,
    });
    await NoteService.create({
      title: 'Test Note 2',
      content: 'Content',
      categoryId: category.id,
    });

    const categories = await CategoryService.getWithNotesCount();
    const found = categories.find(c => c.id === category.id);

    assert.ok(found, 'Should find created category');
    assert.strictEqual(found.notesCount, 2);
    assert.ok(typeof found.notesCount === 'number');

    // Cleanup
    const notes = await NoteService.findAll({ categoryId: category.id });
    for (const note of notes) {
      await NoteService.delete(note.id);
    }
    await CategoryService.delete(category.id);
  });
});
