import { TodoService } from './TodoService.js';
import { CreateTodoCommand } from './commands/CreateTodoCommand.js';
import { TodosCommand } from './commands/TodosCommand.js';
import { TodoByIdCommand } from './commands/TodoByIdCommand.js';
import { ToggleTodoCommand } from './commands/ToggleTodoCommand.js';
import { MoveTodoCommand } from './commands/MoveTodoCommand.js';
import { ScheduleTodoCommand } from './commands/ScheduleTodoCommand.js';
import { LinkTodosCommand } from './commands/LinkTodosCommand.js';
import { UnlinkTodosCommand } from './commands/UnlinkTodosCommand.js';
import { DeleteTodoCommand } from './commands/DeleteTodoCommand.js';
import { BoardCommand } from './commands/BoardCommand.js';

/** Feature descriptor consumed by the core command registry. */
export const todosFeature = {
  name: 'todos',
  service: TodoService,
  commands: [
    CreateTodoCommand,
    TodosCommand,
    TodoByIdCommand,
    ToggleTodoCommand,
    MoveTodoCommand,
    ScheduleTodoCommand,
    LinkTodosCommand,
    UnlinkTodosCommand,
    DeleteTodoCommand,
    BoardCommand,
  ],
};
