import { BaseCommand } from './BaseCommand.js';
import { getInputController } from '../lib/input.js';

/**
 * @fileoverview ExitCommand - Exit the application
 * @module commands/ExitCommand
 */

export class ExitCommand extends BaseCommand {
  static get name() {
    return 'exit';
  }

  static get description() {
    return 'Exit the application';
  }

  static get usage() {
    return 'exit';
  }

  static get aliases() {
    return ['quit', 'q'];
  }

  async execute(args) {
    if (!this.ensureNoArguments(args, ExitCommand.usage)) return;

    this.success('Bye!');
    // The entry point owns shutdown; closing input triggers its single path.
    getInputController()?.close();
  }
}
