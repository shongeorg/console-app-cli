import { BaseCommand } from './BaseCommand.js';
import { commands } from './index.js';

/**
 * @fileoverview HelpCommand - Show available commands
 * @module commands/HelpCommand
 */

export class HelpCommand extends BaseCommand {
  static get name() {
    return 'help';
  }

  static get description() {
    return 'Show available commands';
  }

  static get usage() {
    return 'help';
  }

  static get aliases() {
    return ['?', 'h'];
  }

  async execute(args) {
    if (!this.ensureNoArguments(args, HelpCommand.usage)) return;

    const commandList = Object.entries(commands).map(([name, cmd]) => ({
      command: name,
      description: cmd.description || 'No description',
      usage: cmd.usage || '',
    }));

    console.log('\n\x1b[1mAvailable commands:\x1b[0m\n');
    this.printTable(commandList);
    console.log('\nType a command and press Enter to execute.\n');
  }
}
