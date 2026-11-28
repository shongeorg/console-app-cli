import { BaseCommand } from '../../../commands/BaseCommand.js';
import { NoteService } from '../../../services/NoteService.js';
import { TodoService } from '../TodoService.js';
import { parseDuration, parseDueDate, formatDuration, formatDueDate } from '../time.js';

export class CreateTodoCommand extends BaseCommand {
  static get name() {
    return 'create-todo';
  }

  static get description() {
    return 'Create a todo inside a note (task)';
  }

  static get usage() {
    return 'create-todo {"title":"...","noteId":1,"estimate":"1h30m","spent":"15m","due":"2026-12-01"}';
  }

  static get aliases() {
    return ['todo-create'];
  }

  async execute(payload) {
    if (!payload) {
      this.error('Please provide todo data');
      console.log(`Usage: ${CreateTodoCommand.usage}`);
      return;
    }

    const data = this.parseJSON(payload);
    if (!data) return;

    const required = this.getRequiredFields(data, ['title', 'noteId']);
    if (!required) return;

    const title = this.validateString(required.title, 'title');
    if (title === null) return;

    const noteId = this.validateNumber(required.noteId, 'noteId');
    if (noteId === null) return;

    const note = await NoteService.findById(noteId, false);
    if (!note) {
      this.error(`Note #${noteId} not found`);
      return;
    }

    const estimateMinutes = data.estimate === undefined ? null : parseDuration(data.estimate);
    if (data.estimate !== undefined && estimateMinutes === null) {
      this.error('estimate must be minutes or a duration like 1h30m');
      return;
    }

    const spentMinutes = data.spent === undefined ? null : parseDuration(data.spent);
    if (data.spent !== undefined && spentMinutes === null) {
      this.error('spent must be minutes or a duration like 30m');
      return;
    }

    const dueAt = data.due === undefined ? null : parseDueDate(data.due);
    if (data.due !== undefined && dueAt === null) {
      this.error('due must be YYYY-MM-DD or an ISO date');
      return;
    }

    try {
      const todo = await TodoService.create({
        title,
        noteId,
        estimateMinutes,
        spentMinutes,
        dueAt,
      });
      this.success(`Created todo #${todo.id}: "${todo.title}" in note #${noteId}`);
      console.log(`  Estimate: ${formatDuration(todo.estimateMinutes)}`);
      console.log(`  Due: ${formatDueDate(todo.dueAt)}`);
    } catch (error) {
      this.reportError('Error creating todo', error);
    }
  }
}
