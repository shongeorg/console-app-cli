import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';

/**
 * @fileoverview NotesCommand - List all notes with categories
 * @module commands/NotesCommand
 */

export class NotesCommand extends BaseCommand {
  static get name() {
    return 'notes';
  }

  static get description() {
    return 'List all notes with their categories';
  }

  static get usage() {
    return 'notes';
  }

  static get aliases() {
    return ['n'];
  }

  async execute(args) {
    if (!this.ensureNoArguments(args, NotesCommand.usage)) return;

    const notes = await NoteService.findAll();

    if (notes.length === 0) {
      this.info('No notes found');
      return;
    }

    const tableData = notes.map(note => ({
      id: note.id,
      title: note.title,
      category: note.category?.name || 'N/A',
      archived: note.archived ? 'Yes' : 'No',
    }));

    console.log('\n\x1b[1mNotes:\x1b[0m\n');
    this.printTable(tableData);
    console.log(`\nTotal: ${notes.length}\n`);
  }
}
