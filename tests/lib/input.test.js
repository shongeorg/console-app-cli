import { test } from 'node:test';
import assert from 'node:assert';
import { PassThrough } from 'node:stream';
import { createInputController } from '../../src/lib/input.js';
import { prompt, confirm, password } from '../../src/utils/prompts.js';

function createIO() {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();

  const io = createInputController({ input, output, prompt: '> ' });
  return { io, input, output };
}

test('shared input controller', async () => {
  await test('routes lines to the main loop when no prompt is active', async () => {
    const { io, input } = createIO();
    const line = new Promise((resolve) => io.onLine(resolve));

    input.write('notes\n');

    assert.strictEqual(await line, 'notes');
    io.close();
  });

  await test('a prompt consumes its answer instead of the command loop', async () => {
    const { io, input } = createIO();
    const mainLines = [];
    io.onLine((line) => mainLines.push(line));

    const answer = prompt('Name', { io });
    input.write('Alice\n');

    assert.strictEqual(await answer, 'Alice');
    assert.deepStrictEqual(mainLines, []);
    io.close();
  });

  await test('sequential prompts return control to the CLI afterwards', async () => {
    const { io, input } = createIO();
    let resolveCommand;
    const commandSeen = new Promise((resolve) => {
      resolveCommand = resolve;
    });
    const mainLines = [];
    io.onLine((line) => {
      mainLines.push(line);
      if (line === 'notes') resolveCommand(line);
    });

    const first = prompt('First', { io });
    input.write('one\n');
    assert.strictEqual(await first, 'one');

    const second = prompt('Second', { io });
    input.write('two\n');
    assert.strictEqual(await second, 'two');

    const confirmation = confirm('Continue?', false, { io });
    input.write('y\n');
    assert.strictEqual(await confirmation, true);

    input.write('notes\n');
    assert.strictEqual(await commandSeen, 'notes');
    assert.deepStrictEqual(mainLines, ['notes']);
    io.close();
  });

  await test('rejects an overlapping prompt', async () => {
    const { io } = createIO();
    const active = io.question('First');

    await assert.rejects(io.question('Second'), /already active/);

    io.close();
    await assert.rejects(active, /Input closed/);
  });

  await test('password suspends and resumes the shared controller', async () => {
    const calls = [];
    const io = {
      suspend: () => calls.push('suspend'),
      resume: () => calls.push('resume'),
    };
    const input = new PassThrough();
    const output = new PassThrough();
    output.resume();

    const result = password('Secret', { io, input, output });
    input.write('hunter2\r');

    assert.strictEqual(await result, 'hunter2');
    assert.deepStrictEqual(calls, ['suspend', 'resume']);
  });

  await test('password resumes the controller after interruption', async () => {
    const calls = [];
    const io = {
      suspend: () => calls.push('suspend'),
      resume: () => calls.push('resume'),
    };
    const input = new PassThrough();
    const output = new PassThrough();
    output.resume();

    const result = password('Secret', { io, input, output });
    input.write('\x03');

    await assert.rejects(result, /interrupted/);
    assert.deepStrictEqual(calls, ['suspend', 'resume']);
  });

  await test('close is idempotent and blocks later prompts', async () => {
    const { io, output } = createIO();

    io.close();
    io.close();
    io.prompt();

    assert.strictEqual(io.isClosed(), true);
    assert.strictEqual(output.read()?.toString() ?? '', '');
    await assert.rejects(io.question('Again'), /Input closed/);
  });
});
