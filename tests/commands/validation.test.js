import { test } from 'node:test';
import assert from 'node:assert';
import { PassThrough } from 'node:stream';
import { BaseCommand } from '../../src/commands/BaseCommand.js';
import { CreateNoteCommand } from '../../src/commands/CreateNoteCommand.js';
import { NotesCommand } from '../../src/commands/NotesCommand.js';
import { HistoryCommand } from '../../src/commands/HistoryCommand.js';
import { UpdateNoteCommand } from '../../src/commands/UpdateNoteCommand.js';
import { NoteService } from '../../src/services/NoteService.js';
import { CategoryService } from '../../src/services/CategoryService.js';
import {
  createInputController,
  getInputController,
  setInputController,
} from '../../src/lib/input.js';

function captureConsole(fn) {
  const originalLog = console.log;
  const originalWarn = console.warn;
  const lines = [];

  console.log = (...args) => lines.push(args.map(String).join(' '));
  console.warn = (...args) => lines.push(args.map(String).join(' '));

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.log = originalLog;
      console.warn = originalWarn;
    })
    .then((result) => ({ result, output: lines.join('\n') }));
}

test('command input validation', async () => {
  await test('validateNumber rejects non-positive, malformed and non-primitive values', async () => {
    const command = new BaseCommand();
    const { result, output } = await captureConsole(() => {
      const valid = command.validateNumber('12', 'ID');
      const invalid = [
        command.validateNumber(0, 'ID'),
        command.validateNumber(-1, 'ID'),
        command.validateNumber('abc', 'ID'),
        command.validateNumber({}, 'ID'),
      ];
      return { valid, invalid };
    });

    assert.strictEqual(result.valid, 12);
    assert.deepStrictEqual(result.invalid, [null, null, null, null]);
    assert.match(output, /ID must be a valid number/);
  });

  await test('parseJSON accepts only objects', async () => {
    const command = new BaseCommand();
    const { result, output } = await captureConsole(() => ({
      object: command.parseJSON('{"a":1}'),
      nullValue: command.parseJSON('null'),
      array: command.parseJSON('[]'),
      string: command.parseJSON('"text"'),
    }));

    assert.deepStrictEqual(result.object, { a: 1 });
    assert.strictEqual(result.nullValue, null);
    assert.strictEqual(result.array, null);
    assert.strictEqual(result.string, null);
    assert.match(output, /Expected a JSON object/);
  });

  await test('create rejects non-string required fields without writing', async () => {
    const previousCreate = NoteService.create;
    const previousFindById = CategoryService.findById;
    const created = [];

    CategoryService.findById = async (id) => ({ id, name: 'Category' });
    NoteService.create = async (data) => {
      created.push(data);
      return { id: 1, ...data };
    };

    let output;
    try {
      ({ output } = await captureConsole(() =>
        new CreateNoteCommand().execute(
          JSON.stringify({ title: 123, content: 'text', categoryId: 1 }),
        ),
      ));
    } finally {
      NoteService.create = previousCreate;
      CategoryService.findById = previousFindById;
    }

    assert.match(output, /title must be a non-empty string/);
    assert.strictEqual(created.length, 0);
  });

  await test('commands without arguments reject extra input', async () => {
    const previousFindAll = NoteService.findAll;
    let called = false;
    NoteService.findAll = async () => {
      called = true;
      return [];
    };

    let output;
    try {
      ({ output } = await captureConsole(() => new NotesCommand().execute('extra')));
    } finally {
      NoteService.findAll = previousFindAll;
    }

    assert.strictEqual(called, false);
    assert.match(output, /Unexpected argument\(s\): extra/);
    assert.match(output, /Usage: notes/);
  });

  await test('history rejects unknown actions', async () => {
    const { output } = await captureConsole(() => new HistoryCommand().execute('bogus'));

    assert.match(output, /Unknown history action: bogus/);
    assert.match(output, /Usage: history/);
  });

  await test('update keeps current values when prompts are left empty', async () => {
    const previousIO = getInputController();
    const previousFindById = NoteService.findById;
    const previousFindAll = CategoryService.findAll;
    const previousUpdate = NoteService.update;

    const input = new PassThrough();
    const output = new PassThrough();
    output.resume();
    const io = createInputController({ input, output });
    setInputController(io);

    const answers = ['', '', ''];
    let nextAnswer = 0;
    output.on('data', (chunk) => {
      const text = chunk.toString();
      if (/Enter new title|Enter new content|Enter number/.test(text) && nextAnswer < answers.length) {
        input.write(`${answers[nextAnswer++]}\n`);
      }
    });

    let updated;
    NoteService.findById = async () => ({
      id: 1,
      title: 'Old title',
      content: 'Old content',
      categoryId: 1,
    });
    CategoryService.findAll = async () => [{ id: 1, name: 'Category' }];
    NoteService.update = async (id, data) => {
      updated = { id, ...data };
      return updated;
    };

    try {
      await captureConsole(() => new UpdateNoteCommand().execute('1'));
    } finally {
      setInputController(previousIO);
      NoteService.findById = previousFindById;
      CategoryService.findAll = previousFindAll;
      NoteService.update = previousUpdate;
      io.close();
    }

    assert.deepStrictEqual(updated, {
      id: 1,
      title: 'Old title',
      content: 'Old content',
      categoryId: 1,
    });
  });
});
