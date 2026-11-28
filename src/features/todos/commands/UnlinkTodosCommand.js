import { BaseCommand } from '../../../commands/BaseCommand.js';
import { TodoService } from '../TodoService.js';

export class UnlinkTodosCommand extends BaseCommand {
  static get name() {
    return 'unlink-todos';
  }

  static get description() {
    return 'Remove a link between todos';
  }

  static get usage() {
    return 'unlink-todos <fromTodoId> <toTodoId>';
  }

  static get aliases() {
    return ['todo-unlink'];
  }

  async execute(raw, args = []) {
    const [fromId, toId] = args;
    const from = this.validateNumber(fromId, 'fromTodoId');
    if (from === null) return;

    const to = this.validateNumber(toId, 'toTodoId');
    if (to === null) return;

    try {
      const removed = await TodoService.unlink(from, to);
      if (removed) {
        this.success(`Unlinked todo #${from} from todo #${to}`);
      } else {
        this.info(`No link found from todo #${from} to todo #${to}`);
      }
    } catch (error) {
      this.reportError('Error unlinking todos', error);
    }
  }
}
