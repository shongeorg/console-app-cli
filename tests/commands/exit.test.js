import { test } from 'node:test';
import assert from 'node:assert';
import { PassThrough } from 'node:stream';
import { ExitCommand } from '../../src/commands/ExitCommand.js';
import {
  createInputController,
  getInputController,
  setInputController,
} from '../../src/lib/input.js';

test('ExitCommand delegates shutdown to the input controller', async () => {
  const previousIO = getInputController();
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();

  const io = createInputController({ input, output, prompt: '> ' });
  setInputController(io);

  const originalLog = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.map(String).join(' '));

  try {
    await new ExitCommand().execute();
  } finally {
    console.log = originalLog;
    setInputController(previousIO);
    io.close();
  }

  assert.ok(io.isClosed());
  assert.match(lines.join('\n'), /Bye!/);
});
