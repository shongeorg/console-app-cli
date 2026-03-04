import { HelpCommand } from './HelpCommand.js';
import { CategoriesCommand } from './CategoriesCommand.js';
import { NotesCommand } from './NotesCommand.js';
import { CreateNoteCommand } from './CreateNoteCommand.js';
import { NoteByIdCommand } from './NoteByIdCommand.js';
import { ExitCommand } from './ExitCommand.js';
import { CreateCategoryCommand } from './CreateCategoryCommand.js';
import { DeleteNoteCommand } from './DeleteNoteCommand.js';
import { UpdateNoteCommand } from './UpdateNoteCommand.js';
import { ArchiveNoteCommand } from './ArchiveNoteCommand.js';
import { SearchNotesCommand } from './SearchNotesCommand.js';
import { StatsCommand } from './StatsCommand.js';
import { HistoryCommand } from './HistoryCommand.js';

/**
 * @fileoverview Command registry - all available commands
 * @module commands/index
 */

export const commands = {
  [HelpCommand.name]: HelpCommand,
  [CategoriesCommand.name]: CategoriesCommand,
  [NotesCommand.name]: NotesCommand,
  [CreateNoteCommand.name]: CreateNoteCommand,
  [NoteByIdCommand.name]: NoteByIdCommand,
  [ExitCommand.name]: ExitCommand,
  [CreateCategoryCommand.name]: CreateCategoryCommand,
  [DeleteNoteCommand.name]: DeleteNoteCommand,
  [UpdateNoteCommand.name]: UpdateNoteCommand,
  [ArchiveNoteCommand.name]: ArchiveNoteCommand,
  [SearchNotesCommand.name]: SearchNotesCommand,
  [StatsCommand.name]: StatsCommand,
  [HistoryCommand.name]: HistoryCommand,
};

/**
 * Get command by name or alias
 * @param {string} name - Command name or alias
 * @returns {BaseCommand|null}
 */
export function getCommand(name) {
  // Direct match
  if (commands[name]) {
    return commands[name];
  }

  // Search aliases
  for (const [cmdName, CmdClass] of Object.entries(commands)) {
    if (CmdClass.aliases?.includes(name)) {
      return commands[cmdName];
    }
  }

  return null;
}

/**
 * Get all commands info for help
 * @returns {Array}
 */
export function getCommandsInfo() {
  return Object.entries(commands).map(([name, CmdClass]) => ({
    name,
    description: CmdClass.description,
    usage: CmdClass.usage,
    aliases: CmdClass.aliases || [],
  }));
}
