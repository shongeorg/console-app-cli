import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';
import { CategoryService } from '../services/CategoryService.js';

/**
 * @fileoverview StatsCommand - Show notes statistics
 * @module commands/StatsCommand
 */

export class StatsCommand extends BaseCommand {
  static get name() {
    return 'stats';
  }

  static get description() {
    return 'Show notes statistics';
  }

  static get usage() {
    return 'stats';
  }

  static get aliases() {
    return ['statistics', 'info'];
  }

  async execute(args) {
    if (!this.ensureNoArguments(args, StatsCommand.usage)) return;

    const stats = await NoteService.getStats();
    const categories = await CategoryService.getWithNotesCount();

    console.log('\n\x1b[1m📊 Notes Statistics\x1b[0m\n');

    // Summary
    console.log('\x1b[1mSummary:\x1b[0m');
    console.log(`  Total notes:   ${stats.total}`);
    console.log(`  Active:        \x1b[32m${stats.active}\x1b[0m`);
    console.log(`  Archived:      \x1b[33m${stats.archived}\x1b[0m`);

    // By category
    console.log('\n\x1b[1mNotes by Category:\x1b[0m');
    
    if (categories.length === 0) {
      console.log('  No categories found');
    } else {
      const categoryData = categories.map(cat => ({
        id: cat.id,
        name: cat.name,
        notes: cat.notesCount,
      }));
      
      // Sort by notes count descending
      categoryData.sort((a, b) => b.notes - a.notes);
      
      this.printTable(categoryData);
    }

    console.log();
  }
}
