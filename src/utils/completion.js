import readline from 'node:readline';

/**
 * @fileoverview Tab completion for CLI commands and IDs
 * Pure JS implementation without dependencies
 * @module utils/completion
 */

const ANSI = {
  hide: '\x1b[?25l',
  show: '\x1b[?25h',
};

/**
 * Setup tab completion for readline interface
 * @param {readline.Interface} rl - Readline interface
 * @param {Object} options - Completion options
 * @param {string[]} [options.commands] - Available commands
 * @param {Function} [options.completer] - Custom completer function
 */
export function setupCompletion(rl, options = {}) {
  const { commands = [], completer = null } = options;

  // Default completer
  const defaultCompleter = (line) => {
    const parts = line.trim().split(/\s+/);
    const current = parts[0] || '';
    const args = parts.slice(1).join(' ');

    // If no command yet, complete commands
    if (parts.length === 1 && !line.endsWith(' ')) {
      const matches = commands.filter(cmd => 
        cmd.toLowerCase().startsWith(current.toLowerCase())
      );
      return [matches.length ? matches : commands, current];
    }

    // Command entered, could complete IDs or arguments
    if (completer) {
      return completer(line, current, args);
    }

    return [[], current];
  };

  // Set up readline completion
  rl.completer = defaultCompleter;
  
  // Enable tab completion
  readline.emitKeypressEvents(process.stdin);
  
  if (process.stdin.isTTY) {
    process.stdin.setRawMode?.(true);
  }

  let tabPressCount = 0;
  let lastTabTime = 0;
  let currentLine = '';

  process.stdin.on('keypress', (str, key) => {
    // Handle Ctrl+C
    if (key.ctrl && key.name === 'c') {
      process.emit('SIGINT');
      return;
    }

    // Handle Tab
    if (key?.name === 'tab') {
      const now = Date.now();
      
      // Reset if too much time passed
      if (now - lastTabTime > 2000) {
        tabPressCount = 0;
      }
      
      tabPressCount++;
      lastTabTime = now;

      // Get current line from readline
      const line = rl.line || '';
      currentLine = line;

      // Get completions
      const [completions, partial] = defaultCompleter(line);
      
      if (completions && completions.length > 0) {
        if (completions.length === 1) {
          // Single match - complete it
          rl.write(null, { ctrl: true, name: 'u' }); // Clear line
          rl.write(completions[0] + ' ');
        } else if (completions.length > 1) {
          // Multiple matches - show them
          if (tabPressCount === 1) {
            // First tab - show options
            console.log(`\n\x1b[36m${completions.join('  ')}\x1b[0m`);
            rl.prompt(true);
          } else {
            // Cycle through options
            const index = (tabPressCount - 1) % completions.length;
            rl.write(null, { ctrl: true, name: 'u' });
            rl.write(completions[index] + ' ');
          }
        }
      }
    } else {
      tabPressCount = 0;
    }

    // Handle Enter
    if (key?.name === 'return') {
      if (process.stdin.isTTY) {
        process.stdin.setRawMode?.(false);
      }
    }
  });

  // Cleanup on close
  rl.on('close', () => {
    if (process.stdin.isTTY) {
      process.stdin.setRawMode?.(false);
    }
    process.stdin.removeAllListeners('keypress');
  });
}

/**
 * Create a simple completer for commands
 * @param {string[]} commands - Available commands
 * @returns {Function} Completer function
 */
export function createCommandCompleter(commands) {
  return (line) => {
    const hits = commands.filter(cmd => 
      cmd.toLowerCase().startsWith(line.toLowerCase())
    );
    return [hits.length ? hits : commands, line];
  };
}

/**
 * Simple tab completion without raw mode
 * @param {readline.Interface} rl
 * @param {string[]} commands
 */
export function enableSimpleCompletion(rl, commands) {
  rl.completer = (line) => {
    const hits = commands.filter(cmd => 
      cmd.toLowerCase().startsWith(line.toLowerCase())
    );
    return [hits.length ? hits : commands, line];
  };
}
