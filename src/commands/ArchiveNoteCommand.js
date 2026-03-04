import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';

/**
 * @fileoverview ArchiveNoteCommand - Toggle note archived status
 * @module commands/ArchiveNoteCommand
 */

export class ArchiveNoteCommand extends BaseCommand {
  static get name() {
    return 'archive-note';
  }

  static get description() {
    return 'Toggle archived status of a note';
  }

  static get usage() {
    return 'archive-note <id>';
  }

  static get aliases() {
    return ['archive', 'toggle-archive'];
  }

  async execute(id) {
    const noteId = this.validateNumber(id, 'Note ID');
    if (noteId === null) return;

    const note = await NoteService.findById(noteId, false);
    
    if (!note) {
      this.error(`Note #${noteId} not found`);
      return;
    }

    try {
      const updated = await NoteService.toggleArchive(noteId);
      
      if (updated) {
        const status = updated.archived ? 'archived' : 'unarchived';
        this.success(`Note #${noteId} ${status}`);
        console.log(`  Title: ${updated.title}`);
        console.log(`  Archived: ${updated.archived ? '\x1b[33mYes\x1b[0m' : '\x1b[32mNo\x1b[0m'}`);
      } else {
        this.error('Failed to toggle archive status');
      }
    } catch (error) {
      this.error(`Error: ${error.message}`);
    }
  }
}
