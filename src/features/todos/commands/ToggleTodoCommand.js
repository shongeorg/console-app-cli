import { BaseCommand } from '../../../commands/BaseCommand.js';
import { TodoService } from '../TodoService.js';

export class ToggleTodoCommand extends BaseCommand {
  static get name() {
    return 'todo-done';
  }

  static get description() {
    return 'Toggle todo completion';
  }

  static get usage() {
    return 'todo-done <id>';
  }

  static get aliases() {
    return ['toggle-todo', 'done-todo'];
  }

  async execute(id) {
    const todoId = this.validateNumber(id, 'Todo ID');
    if (todoId === null) return;

    try {
      const current = await TodoService.findById(todoId);
      if (!current) {
        this.error(`Todo #${todoId} not found`);
        return;
      }

      const todo = await TodoService.toggleCompleted(todoId);
      if (!todo) {
        this.error(`Todo #${todoId} not found`);
        return;
      }

      this.success(`Todo #${todoId} ${todo.completed ? 'completed' : 'reopened'}`);
      console.log(`  Title: ${todo.title}`);
      console.log(`  Completed: ${todo.completed ? 'Yes' : 'No'}`);
    } catch (error) {
      this.reportError('Error updating todo', error);
    }
  }
}
