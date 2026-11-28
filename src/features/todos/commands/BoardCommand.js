import { BaseCommand } from '../../../commands/BaseCommand.js';
import { TodoService } from '../TodoService.js';
import { formatDuration, formatDueDate } from '../time.js';

export class BoardCommand extends BaseCommand {
  static get name() {
    return 'board';
  }

  static get description() {
    return 'Show notes as a board with their todos';
  }

  static get usage() {
    return 'board';
  }

  static get aliases() {
    return ['todo-board'];
  }

  async execute() {
    try {
      const notes = await TodoService.getBoard();
      if (notes.length === 0) {
        this.info('No tasks found');
        return;
      }

      for (const note of notes) {
        const category = note.category ? note.category.name : '-';
        console.log(`\n\x1b[1m#${note.id} ${note.title}\x1b[0m \x1b[2m(${category})\x1b[0m`);
        if (note.todos.length === 0) {
          console.log('  \x1b[2mno todos\x1b[0m');
          continue;
        }
        for (const todo of note.todos) {
          const mark = todo.completed ? '\x1b[32m[x]\x1b[0m' : '\x1b[33m[ ]\x1b[0m';
          const estimate = formatDuration(todo.estimateMinutes);
          const due = formatDueDate(todo.dueAt);
          const links = todo.links.length ? ` links:${todo.links.length}` : '';
          console.log(`  ${mark} #${todo.id} ${todo.title}  estimate:${estimate} due:${due}${links}`);
        }
      }
      console.log('');
    } catch (error) {
      this.reportError('Error showing board', error);
    }
  }
}
