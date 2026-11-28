import { initConfig } from './lib/config.js';
import { createShutdownController } from './lib/shutdown.js';
import { getCommand, commands } from './commands/index.js';
import { dd } from './utils/dd.js';
import { saveToHistory, loadHistory } from './utils/history.js';
import { enableSimpleCompletion } from './utils/completion.js';
import { formatError, logDevDetails } from './utils/errors.js';
import { createInputController, setInputController } from './lib/input.js';

/**
 * @fileoverview Main CLI Application Entry Point
 * Interactive console application for managing notes and categories
 * @module index
 */

// Initialize configuration
initConfig();

// Load command history
const history = loadHistory();

// Single owner of stdin: prompts and the REPL share this interface.
const io = createInputController({
  prompt: ' \x1b[36m>\x1b[0m ',
  completer: (line) => {
    const commandNames = Object.keys(commands);
    const hits = commandNames.filter(cmd => 
      cmd.toLowerCase().startsWith(line.toLowerCase())
    );
    return [hits.length ? hits : commandNames, line];
  },
});
setInputController(io);

// All shutdown paths converge here: close input, disconnect once, then exit.
const lifecycle = createShutdownController({
  closeInput: () => io.close(),
});

// Enable tab completion
enableSimpleCompletion(io.rl, Object.keys(commands));

// Load history if available (simple version - just note it)
if (history.length > 0) {
  dd.debug(`History loaded: ${history.length} commands`);
}

// Welcome message
console.log('\n\x1b[1mWelcome to Notes CLI!\x1b[0m');
console.log("Type 'help' for available commands\n");
io.prompt();

// Handle line input
io.onLine(async (line) => {
  const trimmed = line.trim();
  
  // Empty line
  if (!trimmed) {
    io.prompt();
    return;
  }

  // Parse command and arguments
  const parts = trimmed.split(/\s+/);
  let commandName = parts[0];
  const args = parts.slice(1);
  const argsString = args.join(' ');
  
  // Remove quotes from command name if present
  commandName = commandName.replace(/^["']|["']$/g, '');

  // Get command
  const CommandClass = getCommand(commandName);

  if (!CommandClass) {
    dd.error(`Unknown command: ${commandName}`);
    console.log("Type 'help' for available commands.\n");
    io.prompt();
    return;
  }

  // Save to history
  saveToHistory(trimmed);

  // Execute command
  try {
    const command = new CommandClass();
    // First argument stays the raw string for existing commands; structured
    // args let newer feature commands accept multiple arguments safely.
    await command.execute(argsString, args);
  } catch (error) {
    dd.error(formatError(error, 'Error'));
    logDevDetails(error);
  }

  io.prompt();
});

function handleSigint() {
  if (lifecycle.isShuttingDown()) return;
  console.log('\n');
  void lifecycle.shutdown({ code: 130, reason: 'SIGINT' });
}

function handleFatal(reason, error) {
  if (lifecycle.isShuttingDown()) return;
  void lifecycle.shutdown({ code: 1, reason, error });
}

// Normal EOF / `exit`: one shutdown path, no direct process.exit in commands.
io.onClose(() => {
  if (lifecycle.isShuttingDown()) return;
  console.log();
  void lifecycle.shutdown({ reason: 'close' });
});

// readline sees Ctrl+C first in a TTY; the process handler covers other cases.
io.rl.on('SIGINT', handleSigint);
process.on('SIGINT', handleSigint);
process.on('SIGTERM', () => {
  if (lifecycle.isShuttingDown()) return;
  void lifecycle.shutdown({ code: 143, reason: 'SIGTERM' });
});
process.on('uncaughtException', (error) => handleFatal('uncaughtException', error));
process.on('unhandledRejection', (error) => handleFatal('unhandledRejection', error));
