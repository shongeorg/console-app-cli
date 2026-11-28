import { BaseCommand } from './BaseCommand.js';
import { CategoryService } from '../services/CategoryService.js';

/**
 * @fileoverview CategoriesCommand - List all categories with notes
 * @module commands/CategoriesCommand
 */

export class CategoriesCommand extends BaseCommand {
  static get name() {
    return 'categories';
  }

  static get description() {
    return 'List all categories with their notes';
  }

  static get usage() {
    return 'categories';
  }

  static get aliases() {
    return ['cats', 'cat'];
  }

  async execute(args) {
    if (!this.ensureNoArguments(args, CategoriesCommand.usage)) return;

    const categories = await CategoryService.getWithNotesCount();

    if (categories.length === 0) {
      this.info('No categories found');
      return;
    }

    console.log('\n\x1b[1mCategories:\x1b[0m\n');
    this.printTable(categories);
    console.log(`\nTotal: ${categories.length}\n`);
  }
}
