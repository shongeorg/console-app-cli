import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';

/**
 * @fileoverview NoteByIdCommand - Get note by ID
 * @module commands/NoteByIdCommand
 */

export class NoteByIdCommand extends BaseCommand {
  static get name() {
    return 'note';
  }

  static get description() {
    return 'Get note by ID';
  }

  static get usage() {
    return 'note <id>';
  }

  static get aliases() {
    // 'n' belongs to `notes` (see command registry collision checks).
    return [];
  }

  async execute(id) {
    const noteId = this.validateNumber(id, 'ID');
    if (noteId === null) return;

    const note = await NoteService.findById(noteId);

    if (!note) {
      this.error(`Note #${noteId} not found`);
      return;
    }

    console.log('\n\x1b[1mNote Details:\x1b[0m\n');
    this.dump(note);
    console.log();
  }
}
