import { test } from 'node:test';
import assert from 'node:assert';
import { createShutdownController } from '../../src/lib/shutdown.js';

function createHarness(overrides = {}) {
  const calls = {
    close: 0,
    disconnect: 0,
    exit: [],
    exitCodes: [],
  };
  const {
    closeInput = () => {},
    disconnect = async () => {},
    ...rest
  } = overrides;

  const controller = createShutdownController({
    ...rest,
    closeInput: () => {
      calls.close += 1;
      closeInput();
    },
    disconnect: async () => {
      calls.disconnect += 1;
      await disconnect();
    },
    exit: (code) => {
      calls.exit.push(code);
    },
    setExitCode: (code) => {
      calls.exitCodes.push(code);
    },
  });

  return { controller, calls };
}

test('graceful shutdown', async () => {
  await test('closes input, disconnects and exits once', async () => {
    const { controller, calls } = createHarness();

    await controller.shutdown({ reason: 'exit' });

    assert.deepStrictEqual(calls, {
      close: 1,
      disconnect: 1,
      exit: [0],
      exitCodes: [0],
    });
    assert.strictEqual(controller.isShuttingDown(), true);
  });

  await test('coalesces concurrent shutdown requests', async () => {
    let resolveDisconnect;
    const { controller, calls } = createHarness({
      disconnect: () =>
        new Promise((resolve) => {
          resolveDisconnect = resolve;
        }),
    });

    const first = controller.shutdown({ reason: 'close' });
    const second = controller.shutdown({ code: 130, reason: 'SIGINT' });

    assert.strictEqual(first, second);
    resolveDisconnect();
    await first;

    assert.strictEqual(calls.close, 1);
    assert.strictEqual(calls.disconnect, 1);
    assert.deepStrictEqual(calls.exit, [130]);
  });

  await test('uses signal exit codes', async () => {
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
      const { controller, calls } = createHarness();
      await controller.shutdown({ code, reason: signal });
      assert.deepStrictEqual(calls.exit, [code], signal);
    }
  });

  await test('reports fatal errors safely and exits with a failure code', async () => {
    const originalLog = console.log;
    const lines = [];
    console.log = (...args) => lines.push(args.map(String).join(' '));

    const { controller, calls } = createHarness();
    const error = new Error('Fatal: password=hunter2\nstack trace');

    try {
      await controller.shutdown({ code: 1, reason: 'uncaughtException', error });
    } finally {
      console.log = originalLog;
    }

    assert.match(lines.join('\n'), /Fatal error: Fatal: password=<redacted>/);
    assert.doesNotMatch(lines.join('\n'), /hunter2|stack trace/);
    assert.deepStrictEqual(calls.exit, [1]);
  });

  await test('still exits when cleanup itself fails', async () => {
    const { controller, calls } = createHarness({
      closeInput: () => {
        throw new Error('close failed');
      },
      disconnect: async () => {
        throw new Error('disconnect failed');
      },
      reportError: () => {},
    });

    await controller.shutdown();

    assert.strictEqual(calls.close, 1);
    assert.strictEqual(calls.disconnect, 1);
    assert.strictEqual(calls.exitCodes.at(-1), 1);
    assert.deepStrictEqual(calls.exit, [1]);
  });
});
