import { inspect } from "node:util";

/**
 * @fileoverview Enhanced debug/dump utility with colored output
 * Pure JS implementation with extended ANSI styles
 * @module utils/dd
 */

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  underline: "\x1b[4m",
  blink: "\x1b[5m",
  reverse: "\x1b[7m",
  hidden: "\x1b[8m",
  
  // Foreground colors
  black: "\x1b[30m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  white: "\x1b[37m",
  gray: "\x1b[90m",
  
  // Bright foreground
  brightRed: "\x1b[91m",
  brightGreen: "\x1b[92m",
  brightYellow: "\x1b[93m",
  brightBlue: "\x1b[94m",
  brightMagenta: "\x1b[95m",
  brightCyan: "\x1b[96m",
  brightWhite: "\x1b[97m",
  
  // Background colors
  bgBlack: "\x1b[40m",
  bgRed: "\x1b[41m",
  bgGreen: "\x1b[42m",
  bgYellow: "\x1b[43m",
  bgBlue: "\x1b[44m",
  bgMagenta: "\x1b[45m",
  bgCyan: "\x1b[46m",
  bgWhite: "\x1b[47m",
  
  // Special
  key: "\x1b[33m",
  string: "\x1b[32m",
  number: "\x1b[34m",
  boolean: "\x1b[35m",
  null: "\x1b[31m",
  error: "\x1b[1;97;41m",
};

/**
 * Apply color to text
 * @param {string} str - Text to colorize
 * @param {string} color - ANSI color code
 * @returns {string}
 */
export function color(str, color) {
  return `${color}${str}${ANSI.reset}`;
}

/**
 * Colorize object inspection output
 * @param {string} str 
 * @returns {string}
 */
const colorize = (str) => {
  return str
    .replace(/^(\s*)(\w+):/gm, `$1${ANSI.key}$2${ANSI.reset}:`)
    .replace(/: '([^']*)'/g, `: ${ANSI.string}'$1'${ANSI.reset}`)
    .replace(/: (\d+)/g, `: ${ANSI.number}$1${ANSI.reset}`)
    .replace(/: (true|false)/g, `: ${ANSI.boolean}$1${ANSI.reset}`)
    .replace(/: (null)/g, `: ${ANSI.null}$1${ANSI.reset}`);
};

/**
 * Main dd function
 * @param {...any} data - Data to dump
 * @returns {Object} Methods for output
 */
export function dd(...data) {
  const results = data.map(item => {
    const raw = inspect(item, {
      colors: false,
      depth: Infinity,
      sorted: true,
      breakLength: 80,
      numericSeparator: true,
    });
    const colored = colorize(raw);
    return { raw, colored };
  });

  return {
    /** Log with colors */
    log: () => {
      results.forEach(({ colored }) => console.log(colored));
    },
    /** Log as error with red background */
    error: () => {
      results.forEach(({ colored }) => 
        console.error(`${ANSI.error}${colored}${ANSI.reset}`)
      );
    },
    /** Log as warning */
    warn: () => {
      results.forEach(({ colored }) => console.warn(colored));
    },
    /** Log as table */
    table: () => {
      results.forEach(({ raw }) => {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            console.table(parsed);
          } else {
            console.table({ raw });
          }
        } catch {
          console.log(raw);
        }
      });
    },
    /** Log raw without colors */
    raw: () => {
      results.forEach(({ raw }) => console.log(raw));
    },
    /** Log with custom format */
    format: (fn) => {
      results.forEach(({ raw, colored }) => {
        try {
          const parsed = JSON.parse(raw);
          console.log(fn(parsed, colored));
        } catch {
          console.log(fn(raw, colored));
        }
      });
    },
  };
}

/**
 * Print colored text
 * @param {string} str - Text to print
 * @param {string} [bgColor] - Optional background color
 */
dd.print = (str, bgColor) => {
  if (bgColor) {
    console.log(`${bgColor}${str}${ANSI.reset}`);
  } else {
    console.log(str);
  }
};

/**
 * Print success message (green)
 * @param {string} str 
 */
dd.success = (str) => {
  console.log(`${ANSI.green}✓${ANSI.reset} ${str}`);
};

/**
 * Print error message (red)
 * @param {string} str 
 */
dd.error = (str) => {
  console.log(`${ANSI.red}✗${ANSI.reset} ${str}`);
};

/**
 * Print warning message (yellow)
 * @param {string} str 
 */
dd.warn = (str) => {
  console.log(`${ANSI.yellow}⚠${ANSI.reset} ${str}`);
};

/**
 * Print info message (blue)
 * @param {string} str 
 */
dd.info = (str) => {
  console.log(`${ANSI.blue}ℹ${ANSI.reset} ${str}`);
};

/**
 * Print debug message (cyan)
 * @param {string} str 
 */
dd.debug = (str) => {
  console.log(`${ANSI.cyan}⚙${ANSI.reset} ${str}`);
};

/**
 * Create a labeled box around text
 * @param {string} title - Box title
 * @param {string} content - Box content
 */
dd.box = (title, content) => {
  const lines = content.split('\n');
  const maxLen = Math.max(title.length, ...lines.map(l => l.length));
  
  const horizontal = '─'.repeat(maxLen + 4);
  
  console.log(`╭${horizontal}╮`);
  console.log(`│ ${ANSI.bold}${title.padEnd(maxLen + 2)}${ANSI.reset} │`);
  console.log(`├${horizontal}┤`);
  
  for (const line of lines) {
    const padded = line.padEnd(maxLen + 2);
    console.log(`│ ${padded} │`);
  }
  
  console.log(`╰${horizontal}╯`);
};

/**
 * Dump and die (exit after dump)
 * @param {...any} data 
 */
dd.die = (...data) => {
  dd(...data).log();
  process.exit(1);
};
