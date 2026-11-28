import { BaseCommand } from '../../../commands/BaseCommand.js';
import { TodoService } from '../TodoService.js';

export class LinkTodosCommand extends BaseCommand {
  static get name() {
    return 'link-todos';
  }

  static get description() {
    return 'Link one todo to another';
  }

  static get usage() {
    return 'link-todos <fromTodoId> <toTodoId>';
  }

  static get aliases() {
    return ['todo-link'];
  }

  async execute(raw, args = []) {
    const [fromId, toId] = args;
    const from = this.validateNumber(fromId, 'fromTodoId');
    if (from === null) return;

    const to = this.validateNumber(toId, 'toTodoId');
    if (to === null) return;

    try {
      await TodoService.link(from, to);
      this.success(`Linked todo #${from} → todo #${to}`);
    } catch (error) {
      this.reportError('Error linking todos', error);
    }
  }
}
