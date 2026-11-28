import { BaseCommand } from './BaseCommand.js';
import { loadHistory, clearHistory } from '../utils/history.js';
import { confirm } from '../utils/prompts.js';

/**
 * @fileoverview HistoryCommand - Show or clear command history
 * @module commands/HistoryCommand
 */

export class HistoryCommand extends BaseCommand {
  static get name() {
    return 'history';
  }

  static get description() {
    return 'Show or clear command history';
  }

  static get usage() {
    return 'history [clear]';
  }

  static get aliases() {
    // 'h' belongs to `help`; use `hist` for history.
    return ['hist'];
  }

  async execute(arg) {
    const action = String(arg ?? '').trim();

    if (action && action !== 'clear') {
      this.error(`Unknown history action: ${action}`);
      console.log(`Usage: ${HistoryCommand.usage}`);
      return;
    }

    if (action === 'clear') {
      const confirmed = await confirm('Clear all command history?', false);
      
      if (!confirmed) {
        this.info('Cancelled');
        return;
      }
      
      if (clearHistory()) {
        this.success('History cleared');
      } else {
        this.error('Could not clear history');
      }
      return;
    }

    const history = loadHistory();
    
    if (history.length === 0) {
      this.info('No command history');
      return;
    }

    console.log('\n\x1b[1mCommand History:\x1b[0m\n');
    
    // Show last 20 commands
    const recent = history.slice(-20).reverse();
    recent.forEach((cmd, i) => {
      const index = history.length - i;
      console.log(`  \x1b[36m${index}\x1b[0m  ${cmd}`);
    });

    console.log(`\nTotal: ${history.length} commands\n`);
  }
}
