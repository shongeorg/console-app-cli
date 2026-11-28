import { test } from 'node:test';
import assert from 'node:assert';
import { PassThrough } from 'node:stream';
import { readPassword } from '../../src/utils/prompts.js';

function createStreams({ tty = false } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const rawModes = [];
  let text = '';

  output.on('data', (chunk) => {
    text += chunk.toString();
  });

  if (tty) {
    input.isTTY = true;
    input.isRaw = false;
    input.setRawMode = (mode) => {
      rawModes.push(mode);
      input.isRaw = mode;
    };
    output.isTTY = true;
  }

  return { input, output, rawModes, getOutput: () => text };
}

test('readPassword', async () => {
  await test('resolves the entered value without echoing it', async () => {
    const streams = createStreams();
    const promise = readPassword({ message: 'Password', ...streams });

    streams.input.write('secret\r');

    assert.strictEqual(await promise, 'secret');
    assert.match(streams.getOutput(), /Password: /);
    assert.doesNotMatch(streams.getOutput(), /secret/);
    assert.strictEqual(streams.input.listenerCount('keypress'), 0);
    assert.strictEqual(streams.input.listenerCount('end'), 0);
  });

  await test('resolves an empty string when Enter is pressed immediately', async () => {
    const streams = createStreams();
    const promise = readPassword({ message: 'Password', ...streams });

    streams.input.write('\r');

    assert.strictEqual(await promise, '');
  });

  await test('handles backspace', async () => {
    const streams = createStreams();
    const promise = readPassword({ message: 'Password', ...streams });

    streams.input.write('abc\x7f\r');

    assert.strictEqual(await promise, 'ab');
  });

  await test('resolves with buffered input on end of stream', async () => {
    const streams = createStreams();
    const promise = readPassword({ message: 'Password', ...streams });

    streams.input.end('abc');

    assert.strictEqual(await promise, 'abc');
  });

  await test('rejects on Ctrl+C and restores terminal state', async () => {
    const streams = createStreams({ tty: true });
    const promise = readPassword({ message: 'Password', ...streams });

    streams.input.write('\x03');

    await assert.rejects(promise, /interrupted/);
    assert.deepStrictEqual(streams.rawModes, [true, false]);
    assert.match(streams.getOutput(), /\x1b\[\?25h/);
    assert.strictEqual(streams.input.listenerCount('keypress'), 0);
  });

  await test('restores terminal state after Enter', async () => {
    const streams = createStreams({ tty: true });
    const promise = readPassword({ message: 'Password', ...streams });

    streams.input.write('secret\r');

    assert.strictEqual(await promise, 'secret');
    assert.deepStrictEqual(streams.rawModes, [true, false]);
    assert.match(streams.getOutput(), /\x1b\[\?25h\n$/);
    assert.strictEqual(streams.input.listenerCount('keypress'), 0);
  });
});
