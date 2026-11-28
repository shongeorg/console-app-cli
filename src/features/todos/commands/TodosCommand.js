import { BaseCommand } from '../../../commands/BaseCommand.js';
import { TodoService } from '../TodoService.js';
import { formatDuration, formatDueDate } from '../time.js';

export class TodosCommand extends BaseCommand {
  static get name() {
    return 'todos';
  }

  static get description() {
    return 'List todos (all, by note, done or open)';
  }

  static get usage() {
    return 'todos [noteId|done|open]';
  }

  static get aliases() {
    return ['todo-list'];
  }

  async execute(arg) {
    const filter = {};
    const value = arg === undefined ? '' : String(arg).trim().toLowerCase();

    if (value === 'done') {
      filter.completed = true;
    } else if (value === 'open') {
      filter.completed = false;
    } else if (value) {
      const noteId = this.validateNumber(value, 'noteId');
      if (noteId === null) return;
      filter.noteId = noteId;
    }

    try {
      const todos = await TodoService.findAll(filter);
      if (todos.length === 0) {
        this.info('No todos found');
        return;
      }

      this.printTable(todos.map(todo => ({
        id: todo.id,
        title: todo.title,
        done: todo.completed ? 'Yes' : 'No',
        estimate: formatDuration(todo.estimateMinutes),
        spent: formatDuration(todo.spentMinutes),
        due: formatDueDate(todo.dueAt),
        note: todo.note ? `${todo.note.id}: ${todo.note.title}` : '-',
        links: todo.links.length,
      })));
    } catch (error) {
      this.reportError('Error listing todos', error);
    }
  }
}
