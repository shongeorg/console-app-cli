import readline from 'node:readline';

/**
 * @fileoverview Shared input owner for the CLI and interactive prompts
 * @module lib/input
 */

/**
 * Creates a single readline interface whose lines are dispatched either to
 * the active prompt or to the main command loop. This prevents a prompt and
 * the REPL from consuming the same answer.
 *
 * @param {Object} options - Interface options
 * @param {NodeJS.ReadableStream} [options.input] - Input stream
 * @param {NodeJS.WritableStream} [options.output] - Output stream
 * @param {string} [options.prompt] - Main prompt text
 * @param {Function} [options.completer] - Readline completer
 * @returns {Object} Input controller
 */
export function createInputController({
  input = process.stdin,
  output = process.stdout,
  prompt = '> ',
  completer,
  terminal,
} = {}) {
  const rl = readline.createInterface({
    input,
    output,
    prompt,
    completer,
    terminal,
  });

  let waiter = null;
  let lineHandler = null;
  let suspended = false;
  let closed = false;

  rl.on('line', (line) => {
    if (suspended) return;

    if (waiter) {
      const { resolve } = waiter;
      waiter = null;
      resolve(line);
      return;
    }

    lineHandler?.(line);
  });

  rl.on('close', () => {
    closed = true;
    waiter?.reject(new Error('Input closed'));
    waiter = null;
    lineHandler = null;
  });

  const controller = {
    rl,

    /** Ask a question. Only one prompt may be active at a time. */
    question(text) {
      if (closed) {
        return Promise.reject(new Error('Input closed'));
      }

      if (waiter) {
        return Promise.reject(new Error('Another prompt is already active'));
      }

      const answer = new Promise((resolve, reject) => {
        waiter = { resolve, reject };
      });

      if (text) output.write(text);

      return answer;
    },

    /** Register the main command-loop handler. */
    onLine(handler) {
      lineHandler = handler;
    },

    /** Register a handler for interface close (EOF / Ctrl+C). */
    onClose(handler) {
      rl.on('close', handler);
    },

    get hasActivePrompt() {
      return waiter !== null;
    },

    /** Temporarily stop dispatching lines (used by hidden password input). */
    suspend() {
      suspended = true;
      rl.pause();
    },

    /** Resume dispatching lines and redraw the main prompt. */
    resume() {
      if (closed) return;
      suspended = false;
      rl.resume();
      rl.prompt();
    },

    /** Redraw the main prompt when no prompt owns the input. */
    prompt() {
      if (!closed && !suspended) rl.prompt();
    },

    close() {
      if (!closed) rl.close();
    },

    isClosed: () => closed,
  };

  return controller;
}

let sharedController = null;

/** Return the process-wide input controller, if one has been created. */
export function getInputController() {
  return sharedController;
}

/** Replace the process-wide controller (used by the CLI entry point and tests). */
export function setInputController(controller) {
  sharedController = controller;
}
