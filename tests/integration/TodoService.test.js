import { test } from 'node:test';
import assert from 'node:assert';
import { CategoryService } from '../../src/services/CategoryService.js';
import { NoteService } from '../../src/services/NoteService.js';
import { TodoService } from '../../src/features/todos/TodoService.js';

test('TodoService integration with a real test database', async () => {
  const category = await CategoryService.create(`Todo Test ${Date.now()}`);
  const noteA = await NoteService.create({
    title: 'Todo source note',
    content: 'source',
    categoryId: category.id,
  });
  const noteB = await NoteService.create({
    title: 'Todo target note',
    content: 'target',
    categoryId: category.id,
  });

  let todoA;
  let todoB;
  let cascadeNote;
  let cascadeTodo;

  try {
    await test('create - persists title, note and empty state', async () => {
      todoA = await TodoService.create({ title: 'First todo', noteId: noteA.id });
      todoB = await TodoService.create({ title: 'Second todo', noteId: noteA.id });

      assert.ok(todoA.id > 0);
      assert.strictEqual(todoA.title, 'First todo');
      assert.strictEqual(todoA.completed, false);
      assert.strictEqual(todoA.note.id, noteA.id);
      assert.deepStrictEqual(todoA.links, []);
    });

    await test('findAll and findById return persisted todos', async () => {
      const found = await TodoService.findById(todoA.id);
      const inNote = await TodoService.findAll({ noteId: noteA.id });

      assert.strictEqual(found.title, 'First todo');
      assert.ok(inNote.some(todo => todo.id === todoA.id));
      assert.ok(inNote.every(todo => todo.noteId === noteA.id));
    });

    await test('setSchedule persists estimate, spent time and deadline', async () => {
      const due = new Date('2026-12-15T00:00:00.000Z');
      const updated = await TodoService.setSchedule(todoA.id, {
        estimateMinutes: 90,
        spentMinutes: 30,
        dueAt: due,
      });

      assert.strictEqual(updated.estimateMinutes, 90);
      assert.strictEqual(updated.spentMinutes, 30);
      assert.strictEqual(updated.dueAt.toISOString(), due.toISOString());
    });

    await test('update and toggleCompleted change a single todo', async () => {
      const renamed = await TodoService.update(todoA.id, { title: 'Renamed todo' });
      assert.strictEqual(renamed.title, 'Renamed todo');

      const completed = await TodoService.toggleCompleted(todoA.id);
      assert.strictEqual(completed.completed, true);

      const reopened = await TodoService.toggleCompleted(todoA.id);
      assert.strictEqual(reopened.completed, false);
    });

    await test('move transfers a todo to another note', async () => {
      const moved = await TodoService.move(todoB.id, noteB.id);
      assert.strictEqual(moved.note.id, noteB.id);

      const sourceTodos = await TodoService.findAll({ noteId: noteA.id });
      const targetTodos = await TodoService.findAll({ noteId: noteB.id });
      assert.ok(!sourceTodos.some(todo => todo.id === todoB.id));
      assert.ok(targetTodos.some(todo => todo.id === todoB.id));
    });

    await test('link and unlink maintain both directions', async () => {
      await TodoService.link(todoA.id, todoB.id);

      const from = await TodoService.findById(todoA.id);
      const to = await TodoService.findById(todoB.id);
      assert.ok(from.links.some(link => link.direction === 'out' && link.todo.id === todoB.id));
      assert.ok(to.links.some(link => link.direction === 'in' && link.todo.id === todoA.id));

      const removed = await TodoService.unlink(todoA.id, todoB.id);
      assert.strictEqual(removed, true);

      const after = await TodoService.findById(todoA.id);
      assert.deepStrictEqual(after.links, []);
    });

    await test('deleting a linked todo removes its links', async () => {
      await TodoService.link(todoA.id, todoB.id);
      const deleted = await TodoService.delete(todoB.id);
      assert.strictEqual(deleted, true);

      const after = await TodoService.findById(todoA.id);
      assert.deepStrictEqual(after.links, []);
      assert.strictEqual(await TodoService.findById(todoB.id), null);
      todoB = undefined;
    });

    await test('NoteService.findWithTodos exposes note.todos', async () => {
      const note = await NoteService.findWithTodos(noteA.id);
      assert.ok(Array.isArray(note.todos));
      assert.ok(note.todos.some(todo => todo.id === todoA.id));
    });

    await test('concurrent toggles on one todo stay atomic', async () => {
      const before = await TodoService.findById(todoA.id);
      const results = await Promise.all([
        TodoService.toggleCompleted(todoA.id),
        TodoService.toggleCompleted(todoA.id),
      ]);
      const after = await TodoService.findById(todoA.id);

      assert.strictEqual(results.length, 2);
      assert.strictEqual(after.completed, before.completed);
    });

    await test('deleting a note cascades its todos', async () => {
      cascadeNote = await NoteService.create({
        title: 'Cascade note',
        content: 'cascade',
        categoryId: category.id,
      });
      cascadeTodo = await TodoService.create({
        title: 'Cascade todo',
        noteId: cascadeNote.id,
      });

      const deleted = await NoteService.delete(cascadeNote.id);
      assert.strictEqual(deleted, true);
      assert.strictEqual(await TodoService.findById(cascadeTodo.id), null);
      cascadeNote = undefined;
      cascadeTodo = undefined;
    });
  } finally {
    if (cascadeTodo) await TodoService.delete(cascadeTodo.id).catch(() => {});
    if (todoA) await TodoService.delete(todoA.id).catch(() => {});
    if (todoB) await TodoService.delete(todoB.id).catch(() => {});
    if (cascadeNote) await NoteService.delete(cascadeNote.id).catch(() => {});
    await NoteService.delete(noteA.id).catch(() => {});
    await NoteService.delete(noteB.id).catch(() => {});
    await CategoryService.delete(category.id).catch(() => {});
  }
});
