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

    // Find note
    const note = await NoteService.findById(noteId, false);
    
    if (!note) {
      this.error(`Note #${noteId} not found`);
      return;
    }

    console.log(`\n\x1b[1mEditing note #${noteId}\x1b[0m\n`);
    console.log(`Current title: ${note.title}`);
    console.log(`Current content: ${note.content || '(empty)'}`);
    console.log(`Current category ID: ${note.categoryId}\n`);

    // Prompt for new values (empty = keep current)
    const newTitle = await prompt('Enter new title', { default: note.title });
    const newContent = await prompt('Enter new content', { default: note.content || '' });
    
    // Get categories for selection
    const categories = await CategoryService.findAll();
    const categoryChoices = categories.map(c => `${c.id}: ${c.name}`);
    const selectedCategory = await select(
      'Select category:',
      categoryChoices,
      categories.findIndex(c => c.id === note.categoryId)
    );
    
    const selectedCategoryId = parseInt(selectedCategory.split(':')[0], 10);

    try {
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
      this.error(`Error updating note: ${error.message}`);
    }
  }
}
