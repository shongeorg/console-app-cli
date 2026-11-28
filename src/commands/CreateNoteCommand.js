import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';
import { CategoryService } from '../services/CategoryService.js';

/**
 * @fileoverview CreateNoteCommand - Create a new note
 * @module commands/CreateNoteCommand
 */

export class CreateNoteCommand extends BaseCommand {
  static get name() {
    return 'create';
  }

  static get description() {
    return 'Create a new note';
  }

  static get usage() {
    return 'create {"title":"...","content":"...","categoryId":1}';
  }

  static get aliases() {
    return ['new', 'add'];
  }

  async execute(noteData) {
    if (!noteData) {
      this.error('Please provide note data');
      console.log(`Usage: ${CreateNoteCommand.usage}`);
      return;
    }

    const parsedData = this.parseJSON(noteData);
    if (!parsedData) return;

    const requiredFields = this.getRequiredFields(parsedData, [
      'title',
      'content',
      'categoryId',
    ]);

    if (!requiredFields) return;

    const title = this.validateString(requiredFields.title, 'title');
    if (title === null) return;

    const content = this.validateString(requiredFields.content, 'content');
    if (content === null) return;

    const { categoryId } = requiredFields;
    const numCategoryId = this.validateNumber(categoryId, 'categoryId');
    if (numCategoryId === null) return;

    // Verify category exists
    const category = await CategoryService.findById(numCategoryId);
    if (!category) {
      this.error(`Category with ID ${numCategoryId} not found`);
      return;
    }

    try {
      const newNote = await NoteService.create({
        title,
        content,
        categoryId: numCategoryId,
      });
      
      this.success(`Created note #${newNote.id}: "${newNote.title}"`);
    } catch (error) {
      this.reportError('Error creating note', error);
    }
  }
}
