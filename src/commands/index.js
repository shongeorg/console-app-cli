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
import { features } from '../features/index.js';

/**
 * @fileoverview Command registry - core commands plus feature modules
 * @module commands/index
 */

const coreCommands = {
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

// Feature modules contribute commands without touching the core registry logic.
const featureCommands = Object.assign(
  {},
  ...features.flatMap(feature => feature.commands || []).map(Command => ({
    [Command.name]: Command,
  })),
);

export const commands = { ...coreCommands, ...featureCommands };

/**
 * Find command names or aliases claimed by more than one owner.
 * A token shared by a command's own name and its own alias is allowed.
 * @param {Record<string, Function>} map - Command registry to inspect
 * @returns {string[]} Human-readable collisions
 */
export function findCommandCollisions(map) {
  const owners = new Map();
  const collisions = [];

  const claim = (token, source, owner) => {
    const previous = owners.get(token);
    if (previous && previous !== owner) {
      collisions.push(`"${token}" (${source}) is claimed by ${previous} and ${owner}`);
      return;
    }
    owners.set(token, owner);
  };

  for (const name of Object.keys(map)) {
    claim(name, 'command name', name);
  }

  for (const [name, CommandClass] of Object.entries(map)) {
    for (const alias of CommandClass.aliases || []) {
      claim(alias, `alias of ${name}`, name);
    }
  }

  return collisions;
}

const collisions = findCommandCollisions(commands);
if (collisions.length > 0) {
  throw new Error(`Duplicate command names or aliases: ${collisions.join('; ')}`);
}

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
