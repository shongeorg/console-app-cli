import { BaseCommand } from '../../../commands/BaseCommand.js';
import { confirm } from '../../../utils/prompts.js';
import { TodoService } from '../TodoService.js';

export class DeleteTodoCommand extends BaseCommand {
  static get name() {
    return 'delete-todo';
  }

  static get description() {
    return 'Delete a todo by ID (with confirmation)';
  }

  static get usage() {
    return 'delete-todo <id>';
  }

  static get aliases() {
    return ['todo-delete'];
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

      console.log(`\nDeleting todo: \x1b[1m${todo.title}\x1b[0m\n`);
      const ok = await confirm('Are you sure you want to delete this todo?', false);
      if (!ok) {
        this.info('Deletion cancelled');
        return;
      }

      const deleted = await TodoService.delete(todoId);
      if (deleted) {
        this.success(`Todo #${todoId} deleted successfully`);
      } else {
        this.error(`Todo #${todoId} not found`);
      }
    } catch (error) {
      this.reportError('Error deleting todo', error);
    }
  }
}
