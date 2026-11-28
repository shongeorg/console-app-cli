import { BaseCommand } from './BaseCommand.js';
import { NoteService } from '../services/NoteService.js';
import { prompt } from '../utils/prompts.js';

/**
 * @fileoverview SearchNotesCommand - Search notes by title/content
 * @module commands/SearchNotesCommand
 */

export class SearchNotesCommand extends BaseCommand {
  static get name() {
    return 'search-notes';
  }

  static get description() {
    return 'Search notes by title or content';
  }

  static get usage() {
    return 'search-notes <query>';
  }

  static get aliases() {
    return ['search', 'find-notes', 'find'];
  }

  async execute(query) {
    let searchTerm = query?.trim();

    // If no query provided, prompt interactively
    if (!searchTerm) {
      searchTerm = (await prompt('Enter search query')).trim();
      
      if (!searchTerm) {
        this.error('Search query is required');
        return;
      }
    }

    const notes = await NoteService.findAll({ search: searchTerm });

    if (notes.length === 0) {
      this.info(`No notes found matching "${searchTerm}"`);
      return;
    }

    const tableData = notes.map(note => ({
      id: note.id,
      title: note.title,
      category: note.category?.name || 'N/A',
      archived: note.archived ? 'Yes' : 'No',
      preview: note.content 
        ? (note.content.length > 50 ? note.content.substring(0, 50) + '...' : note.content)
        : '(no content)',
    }));

    console.log(`\n\x1b[1mSearch results for "${searchTerm}"\x1b[0m\n`);
    this.printTable(tableData);
    console.log(`\nFound: ${notes.length} note(s)\n`);
  }
}
