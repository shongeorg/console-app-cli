import { initConfig } from './lib/config.js';
import { connectPrisma, disconnectPrisma } from './lib/prisma.js';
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
    await command.execute(argsString);
  } catch (error) {
    dd.error(formatError(error, 'Error'));
    logDevDetails(error);
  }

  io.prompt();
});

// Handle close (Ctrl+C or exit)
io.onClose(async () => {
  console.log();
  await disconnectPrisma();
  process.exit(0);
});

// Handle SIGINT (Ctrl+C)
process.on('SIGINT', async () => {
  console.log('\n');
  await disconnectPrisma();
  process.exit(0);
});
