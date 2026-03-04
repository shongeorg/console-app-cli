import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';
import { confirm } from '../utils/prompts.js';

/**
 * @fileoverview DeleteNoteCommand - Delete a note with confirmation
 * @module commands/DeleteNoteCommand
 */

export class DeleteNoteCommand extends BaseCommand {
  static get name() {
    return 'delete-note';
  }

  static get description() {
    return 'Delete a note by ID (with confirmation)';
  }

  static get usage() {
    return 'delete-note <id>';
  }

  static get aliases() {
    return ['del-note', 'remove-note', 'delete'];
  }

  async execute(id) {
    const noteId = this.validateNumber(id, 'Note ID');
    if (noteId === null) return;

    // Find note first
    const note = await NoteService.findById(noteId, false);
    
    if (!note) {
      this.error(`Note #${noteId} not found`);
      return;
    }

    // Show note info
    console.log(`\nDeleting note: \x1b[1m${note.title}\x1b[0m\n`);

    // Confirm deletion
    const confirmed = await confirm('Are you sure you want to delete this note?', false);
    
    if (!confirmed) {
      this.info('Deletion cancelled');
      return;
    }

    try {
      const deleted = await NoteService.delete(noteId);
      
      if (deleted) {
        this.success(`Note #${noteId} deleted successfully`);
      } else {
        this.error('Failed to delete note');
      }
    } catch (error) {
      this.error(`Error deleting note: ${error.message}`);
    }
  }
}
