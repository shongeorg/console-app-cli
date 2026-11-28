import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';
import { CategoryService } from '../services/CategoryService.js';
import { prompt, select } from '../utils/prompts.js';

/**
 * @fileoverview UpdateNoteCommand - Update a note interactively
 * @module commands/UpdateNoteCommand
 */

export class UpdateNoteCommand extends BaseCommand {
  static get name() {
    return 'update-note';
  }

  static get description() {
    return 'Update a note by ID (interactive)';
  }

  static get usage() {
    return 'update-note <id>';
  }

  static get aliases() {
    return ['edit-note', 'update', 'edit'];
  }

  async execute(id) {
    const noteId = this.validateNumber(id, 'Note ID');
    if (noteId === null) return;

    try {
      const note = await NoteService.findById(noteId, false);

      if (!note) {
        this.error(`Note #${noteId} not found`);
        return;
      }

      console.log(`\n\x1b[1mEditing note #${noteId}\x1b[0m\n`);
      console.log(`Current title: ${note.title}`);
      console.log(`Current content: ${note.content || '(empty)'}`);
      console.log(`Current category ID: ${note.categoryId}\n`);

      // Empty answers keep the current values.
      const titleAnswer = await prompt('Enter new title', { default: note.title });
      const contentAnswer = await prompt('Enter new content', { default: note.content || '' });
      const newTitle = titleAnswer.trim() || note.title;
      const newContent = contentAnswer.trim() || note.content || '';

      const categories = await CategoryService.findAll();
      const categoryChoices = categories.map(c => `${c.id}: ${c.name}`);
      const selectedCategory = await select(
        'Select category:',
        categoryChoices,
        categories.findIndex(c => c.id === note.categoryId)
      );

      const selectedCategoryId = this.validateNumber(
        selectedCategory.split(':')[0],
        'Category ID'
      );
      if (selectedCategoryId === null) return;

      const updated = await NoteService.update(noteId, {
        title: newTitle,
        content: newContent,
        categoryId: selectedCategoryId,
      });

      if (updated) {
        this.success(`Note #${noteId} updated successfully`);
        this.dump(updated);
      } else {
        this.error('Failed to update note');
      }
    } catch (error) {
      this.reportError('Error updating note', error);
    }
  }
}
