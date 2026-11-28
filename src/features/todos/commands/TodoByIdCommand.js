import { BaseCommand } from '../../../commands/BaseCommand.js';
import { TodoService } from '../TodoService.js';
import { formatDuration, formatDueDate } from '../time.js';

export class TodoByIdCommand extends BaseCommand {
  static get name() {
    return 'todo';
  }

  static get description() {
    return 'Show todo details and links';
  }

  static get usage() {
    return 'todo <id>';
  }

  static get aliases() {
    return ['todo-show'];
  }

  async execute(id) {
    const todoId = this.validateNumber(id, 'Todo ID');
    if (todoId === null) return;

    try {
      const todo = await TodoService.findById(todoId);
      if (!todo) {
        this.error(`Todo #${todoId} not found`);
        return;
      }

      console.log('\n\x1b[1mTodo Details:\x1b[0m\n');
      console.log(`  ID: ${todo.id}`);
      console.log(`  Title: ${todo.title}`);
      console.log(`  Completed: ${todo.completed ? 'Yes' : 'No'}`);
      console.log(`  Note: ${todo.note ? `${todo.note.id}: ${todo.note.title}` : '-'}`);
      console.log(`  Estimate: ${formatDuration(todo.estimateMinutes)}`);
      console.log(`  Spent: ${formatDuration(todo.spentMinutes)}`);
      console.log(`  Due: ${formatDueDate(todo.dueAt)}`);

      if (todo.links.length === 0) {
        console.log('  Links: none');
      } else {
        console.log('  Links:');
        for (const link of todo.links) {
          console.log(`    ${link.direction === 'out' ? '→' : '←'} #${link.todo.id}: ${link.todo.title}${link.todo.completed ? ' (done)' : ''}`);
        }
      }
      console.log('');
    } catch (error) {
      this.reportError('Error showing todo', error);
    }
  }
}
