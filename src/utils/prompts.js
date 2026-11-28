import readline, { emitKeypressEvents } from 'node:readline';

/**
 * @fileoverview Interactive prompts (like inquirer)
 * Pure JS implementation without dependencies
 * @module utils/prompts
 */

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  hide: '\x1b[?25l',
  show: '\x1b[?25h',
};

/**
 * Create readline interface
 * @returns {readline.Interface}
 */
function createRL() {
  return readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
}

/**
 * Prompt for text input
 * @param {string} message - Prompt message
 * @param {Object} options - Options
 * @param {string} [options.default] - Default value
 * @param {RegExp} [options.validate] - Validation regex
 * @param {string} [options.errorMsg] - Error message for invalid input
 * @returns {Promise<string>}
 */
export async function prompt(message, options = {}) {
  const rl = createRL();
  const { 
    default: defaultValue, 
    validate, 
    errorMsg = 'Invalid input' 
  } = options;

  const promptText = defaultValue !== undefined
    ? `${message} ${ANSI.dim}[${defaultValue}]${ANSI.reset}: `
    : `${message}: `;

  return new Promise((resolve) => {
    rl.question(promptText, (answer) => {
      rl.close();
      
      let result = answer || defaultValue || '';
      
      if (validate && result && !validate.test(result)) {
        console.log(`${ANSI.yellow}⚠ ${errorMsg}${ANSI.reset}`);
        resolve(prompt(message, options)); // Retry
        return;
      }
      
      resolve(result);
    });
  });
}

/**
 * Read a hidden password from a single input stream.
 * Terminal-specific behavior is isolated here so it can be tested with fake streams.
 * @param {Object} options - Reader options
 * @param {string} [options.message] - Prompt message
 * @param {NodeJS.ReadableStream} [options.input] - Input stream
 * @param {NodeJS.WritableStream} [options.output] - Output stream
 * @returns {Promise<string>} Entered password (may be empty)
 */
export function readPassword({ message = 'Password', input = process.stdin, output = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    let value = '';
    let finished = false;

    const isTTY = Boolean(input.isTTY && output.isTTY);
    const wasRaw = input.isRaw === true;

    emitKeypressEvents(input);

    const cleanup = () => {
      input.removeListener('keypress', onKeypress);
      input.removeListener('end', onEnd);
      input.removeListener('error', onError);

      if (isTTY) {
        if (typeof input.setRawMode === 'function') {
          input.setRawMode(wasRaw);
        }
        output.write(`${ANSI.show}\n`);
      }
    };

    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      cleanup();

      if (error) {
        reject(error);
      } else {
        resolve(result);
      }
    };

    const onKeypress = (str, key) => {
      if (key?.ctrl && key.name === 'c') {
        finish(new Error('Password input interrupted'));
        return;
      }

      if (key?.name === 'return' || str === '\r' || str === '\n') {
        finish(null, value);
        return;
      }

      if (key?.name === 'backspace') {
        value = value.slice(0, -1);
        return;
      }

      if (key?.ctrl || key?.meta) return;
      if (typeof str === 'string') value += str;
    };

    const onEnd = () => finish(null, value);
    const onError = (error) => finish(error);

    input.on('keypress', onKeypress);
    input.once('end', onEnd);
    input.once('error', onError);

    output.write(`${message}: `);

    if (isTTY) {
      output.write(ANSI.hide);
      if (typeof input.setRawMode === 'function') {
        input.setRawMode(true);
      }
    }

    input.resume();
  });
}

/**
 * Prompt for password (hidden input)
 * @param {string} message - Prompt message
 * @returns {Promise<string>}
 */
export function password(message) {
  return readPassword({ message });
}

/**
 * Prompt for confirmation
 * @param {string} message - Confirmation message
 * @param {boolean} [defaultYes] - Default to yes
 * @returns {Promise<boolean>}
 */
export async function confirm(message, defaultYes = false) {
  const rl = createRL();
  const defaultText = defaultYes ? 'Y/n' : 'y/N';
  
  return new Promise((resolve) => {
    rl.question(`${message} ${ANSI.dim}[${defaultText}]${ANSI.reset}: `, (answer) => {
      rl.close();
      
      const normalized = answer.toLowerCase().trim();
      
      if (!normalized) {
        resolve(defaultYes);
      } else if (['y', 'yes'].includes(normalized)) {
        resolve(true);
      } else if (['n', 'no'].includes(normalized)) {
        resolve(false);
      } else {
        console.log(`${ANSI.yellow}⚠ Please answer y or n${ANSI.reset}`);
        resolve(confirm(message, defaultYes)); // Retry
      }
    });
  });
}

/**
 * Prompt for single choice selection
 * @param {string} message - Prompt message
 * @param {string[]} choices - Array of choices
 * @param {number} [defaultIndex] - Default choice index
 * @returns {Promise<string>} Selected choice
 */
export async function select(message, choices, defaultIndex) {
  const rl = createRL();
  
  console.log(`${ANSI.bold}${message}${ANSI.reset}`);
  choices.forEach((choice, i) => {
    const isDefault = i === defaultIndex;
    const marker = isDefault ? `${ANSI.green}›${ANSI.reset}` : ' ';
    const defaultText = isDefault ? ` ${ANSI.dim}(default)${ANSI.reset}` : '';
    console.log(`  ${marker} ${i + 1}) ${choice}${defaultText}`);
  });
  
  return new Promise((resolve) => {
    rl.question(`${ANSI.cyan}Enter number (1-${choices.length})${ANSI.reset}: `, (answer) => {
      rl.close();
      
      const num = parseInt(answer, 10);
      
      if (isNaN(num) || num < 1 || num > choices.length) {
        if (defaultIndex !== undefined) {
          resolve(choices[defaultIndex]);
          return;
        }
        console.log(`${ANSI.yellow}⚠ Please enter a number between 1 and ${choices.length}${ANSI.reset}`);
        resolve(select(message, choices, defaultIndex)); // Retry
        return;
      }
      
      resolve(choices[num - 1]);
    });
  });
}

/**
 * Prompt for multiple selections
 * @param {string} message - Prompt message
 * @param {string[]} choices - Array of choices
 * @returns {Promise<string[]>} Selected choices
 */
export async function multiSelect(message, choices) {
  const rl = createRL();
  
  console.log(`${ANSI.bold}${message}${ANSI.reset}`);
  console.log(`${ANSI.dim}(Separate multiple choices with commas, e.g., 1,3,5)${ANSI.reset}`);
  choices.forEach((choice, i) => {
    console.log(`  ${i + 1}) ${choice}`);
  });
  
  return new Promise((resolve) => {
    rl.question(`${ANSI.cyan}Enter numbers${ANSI.reset}: `, (answer) => {
      rl.close();
      
      const indices = answer
        .split(',')
        .map(s => parseInt(s.trim(), 10))
        .filter(n => !isNaN(n) && n >= 1 && n <= choices.length);
      
      if (indices.length === 0) {
        console.log(`${ANSI.yellow}⚠ Please enter at least one valid number${ANSI.reset}`);
        resolve(multiSelect(message, choices)); // Retry
        return;
      }
      
      const selected = indices.map(i => choices[i - 1]);
      resolve(selected);
    });
  });
}
