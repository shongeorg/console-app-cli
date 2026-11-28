import { BaseCommand } from './BaseCommand.js';
import { CategoryService } from '../services/CategoryService.js';
import { prompt } from '../utils/prompts.js';

/**
 * @fileoverview CreateCategoryCommand - Create a new category interactively
 * @module commands/CreateCategoryCommand
 */

export class CreateCategoryCommand extends BaseCommand {
  static get name() {
    return 'create-category';
  }

  static get description() {
    return 'Create a new category (interactive)';
  }

  static get usage() {
    return 'create-category [name]';
  }

  static get aliases() {
    return ['add-category', 'new-category', 'create-cat'];
  }

  async execute(name) {
    let categoryName = name?.trim();

    // If no name provided, prompt interactively
    if (!categoryName) {
      categoryName = (await prompt('Enter category name')).trim();
      
      if (!categoryName) {
        this.error('Category name is required');
        return;
      }
    }

    try {
      const category = await CategoryService.create(categoryName);
      this.success(`Created category #${category.id}: "${category.name}"`);
    } catch (error) {
      this.reportError('Error creating category', error);
    }
  }
}
