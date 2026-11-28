import { BaseCommand } from '../../../commands/BaseCommand.js';
import { NoteService } from '../../../services/NoteService.js';
import { TodoService } from '../TodoService.js';

export class MoveTodoCommand extends BaseCommand {
  static get name() {
    return 'move-todo';
  }

  static get description() {
    return 'Move a todo to another note (task)';
  }

  static get usage() {
    return 'move-todo <todoId> <noteId>';
  }

  static get aliases() {
    return ['todo-move'];
  }

  async execute(raw, args = []) {
    const [id, noteId] = args;
    const todoId = this.validateNumber(id, 'Todo ID');
    if (todoId === null) return;

    const targetId = this.validateNumber(noteId, 'noteId');
    if (targetId === null) return;

    try {
      const todo = await TodoService.findById(todoId);
      if (!todo) {
        this.error(`Todo #${todoId} not found`);
        return;
      }

      const target = await NoteService.findById(targetId, false);
      if (!target) {
        this.error(`Note #${targetId} not found`);
        return;
      }

      const moved = await TodoService.move(todoId, targetId);
      if (!moved) {
        this.error(`Todo #${todoId} not found`);
        return;
      }

      const from = todo.note ? `${todo.note.id}: ${todo.note.title}` : '-';
      const to = `${target.id}: ${target.title}`;
      this.success(`Moved todo #${todoId} from ${from} to ${to}`);
    } catch (error) {
      this.reportError('Error moving todo', error);
    }
  }
}
