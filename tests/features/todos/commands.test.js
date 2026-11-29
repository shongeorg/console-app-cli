import { test } from 'node:test';
import assert from 'node:assert';
import { CreateTodoCommand } from '../../../src/features/todos/commands/CreateTodoCommand.js';
import { ToggleTodoCommand } from '../../../src/features/todos/commands/ToggleTodoCommand.js';
import { MoveTodoCommand } from '../../../src/features/todos/commands/MoveTodoCommand.js';
import { ScheduleTodoCommand } from '../../../src/features/todos/commands/ScheduleTodoCommand.js';
import { LinkTodosCommand } from '../../../src/features/todos/commands/LinkTodosCommand.js';
import { UnlinkTodosCommand } from '../../../src/features/todos/commands/UnlinkTodosCommand.js';
import { TodosCommand } from '../../../src/features/todos/commands/TodosCommand.js';
import { TodoByIdCommand } from '../../../src/features/todos/commands/TodoByIdCommand.js';
import { NoteByIdCommand } from '../../../src/commands/NoteByIdCommand.js';
import { TodoService } from '../../../src/features/todos/TodoService.js';
import { NoteService } from '../../../src/services/NoteService.js';

async function withStubs(stubs, run) {
  const originals = stubs.map(([target, key]) => [target, key, target[key]]);
  const originalLog = console.log;
  console.log = () => {};

  for (const [target, key, value] of stubs) target[key] = value;

  try {
    return await run();
  } finally {
    for (const [target, key, value] of originals) target[key] = value;
    console.log = originalLog;
  }
}

test('todo commands', async () => {
  await test('create-todo validates and passes parsed schedule data', async () => {
    let received;
    await withStubs([
      [NoteService, 'findById', async () => ({ id: 219 })],
      [TodoService, 'create', async data => {
        received = data;
        return { id: 1, title: data.title, estimateMinutes: data.estimateMinutes, dueAt: data.dueAt };
      }],
    ], async () => {
      await new CreateTodoCommand().execute(
        '{"title":"Collect metrics","noteId":219,"estimate":"1h30m","due":"2026-12-05"}',
      );
    });

    assert.strictEqual(received.title, 'Collect metrics');
    assert.strictEqual(received.noteId, 219);
    assert.strictEqual(received.estimateMinutes, 90);
    assert.strictEqual(received.dueAt.toISOString(), '2026-12-05T00:00:00.000Z');
  });

  await test('create-todo rejects bad input without writing', async () => {
    let calls = 0;
    await withStubs([
      [NoteService, 'findById', async () => ({ id: 219 })],
      [TodoService, 'create', async () => { calls += 1; return {}; }],
    ], async () => {
      const command = new CreateTodoCommand();
      await command.execute('{bad json}');
      await command.execute('{"title":"x"}');
      await command.execute('{"title":"x","noteId":219,"estimate":"abc"}');
      await command.execute('{"title":"x","noteId":219,"due":"2026-02-30"}');
    });

    assert.strictEqual(calls, 0);
  });

  await test('todo-done toggles only an existing todo', async () => {
    let toggled;
    await withStubs([
      [TodoService, 'findById', async id => ({ id: Number(id), title: 'x' })],
      [TodoService, 'toggleCompleted', async id => {
        toggled = Number(id);
        return { id: Number(id), title: 'x', completed: true };
      }],
    ], async () => {
      await new ToggleTodoCommand().execute('7', ['7']);
    });
    assert.strictEqual(toggled, 7);

    let toggledMissing = false;
    await withStubs([
      [TodoService, 'findById', async () => null],
      [TodoService, 'toggleCompleted', async () => { toggledMissing = true; return null; }],
    ], async () => {
      await new ToggleTodoCommand().execute('999', ['999']);
    });
    assert.strictEqual(toggledMissing, false);
  });

  await test('move-todo moves between notes and rejects missing target', async () => {
    let moved;
    await withStubs([
      [TodoService, 'findById', async () => ({ id: 1, title: 'x', note: { id: 219, title: 'A' } })],
      [NoteService, 'findById', async id => ({ id: Number(id), title: 'B' })],
      [TodoService, 'move', async (id, noteId) => {
        moved = [Number(id), Number(noteId)];
        return { id: Number(id), noteId: Number(noteId) };
      }],
    ], async () => {
      await new MoveTodoCommand().execute('1 220', ['1', '220']);
    });
    assert.deepStrictEqual(moved, [1, 220]);

    let movedMissing = false;
    await withStubs([
      [TodoService, 'findById', async () => ({ id: 1, note: { id: 219 } })],
      [NoteService, 'findById', async () => null],
      [TodoService, 'move', async () => { movedMissing = true; return null; }],
    ], async () => {
      await new MoveTodoCommand().execute('1 999', ['1', '999']);
    });
    assert.strictEqual(movedMissing, false);
  });

  await test('schedule-todo applies duration and deadline changes', async () => {
    let received;
    await withStubs([
      [TodoService, 'findById', async () => ({ id: 1 })],
      [TodoService, 'setSchedule', async (id, data) => {
        received = { id: Number(id), ...data };
        return { id: Number(id), ...data };
      }],
    ], async () => {
      await new ScheduleTodoCommand().execute(
        '1 {"estimate":"2h30m","spent":"1h","due":"2026-12-10"}',
        ['1', '{"estimate":"2h30m","spent":"1h","due":"2026-12-10"}'],
      );
    });

    assert.strictEqual(received.id, 1);
    assert.strictEqual(received.estimateMinutes, 150);
    assert.strictEqual(received.spentMinutes, 60);
    assert.strictEqual(received.dueAt.toISOString(), '2026-12-10T00:00:00.000Z');
  });

  await test('link and unlink use the requested todo ids', async () => {
    let linkArgs;
    let unlinkArgs;
    await withStubs([
      [TodoService, 'link', async (from, to) => { linkArgs = [from, to]; return {}; }],
      [TodoService, 'unlink', async (from, to) => { unlinkArgs = [from, to]; return true; }],
    ], async () => {
      await new LinkTodosCommand().execute('1 2', ['1', '2']);
      await new UnlinkTodosCommand().execute('1 2', ['1', '2']);
    });
    assert.deepStrictEqual(linkArgs, [1, 2]);
    assert.deepStrictEqual(unlinkArgs, [1, 2]);
  });

  await test('todos command forwards filters without touching the database', async () => {
    let filter;
    await withStubs([
      [TodoService, 'findAll', async options => {
        filter = options;
        return [];
      }],
    ], async () => {
      await new TodosCommand().execute('done', ['done']);
      await new TodoByIdCommand().execute('999', ['999']);
    });
    assert.deepStrictEqual(filter, { completed: true });
  });

  await test('note <id> todos asks the service for the todos relation', async () => {
    let withTodosCalls = 0;
    let plainCalls = 0;
    await withStubs([
      [NoteService, 'findWithTodos', async () => { withTodosCalls += 1; return {}; }],
      [NoteService, 'findById', async () => { plainCalls += 1; return {}; }],
    ], async () => {
      await new NoteByIdCommand().execute('219 todos', ['219', 'todos']);
      await new NoteByIdCommand().execute('219', ['219']);
    });
    assert.strictEqual(withTodosCalls, 1);
    assert.strictEqual(plainCalls, 1);
  });
});
