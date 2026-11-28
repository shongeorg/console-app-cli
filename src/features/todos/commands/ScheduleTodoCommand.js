import { BaseCommand } from '../../../commands/BaseCommand.js';
import { TodoService } from '../TodoService.js';
import { parseDuration, parseDueDate, formatDuration, formatDueDate } from '../time.js';

export class ScheduleTodoCommand extends BaseCommand {
  static get name() {
    return 'schedule-todo';
  }

  static get description() {
    return 'Set todo estimate, spent time and deadline';
  }

  static get usage() {
    return 'schedule-todo <id> {"estimate":"2h","spent":"30m","due":"2026-12-01"}';
  }

  static get aliases() {
    return ['todo-schedule'];
  }

  async execute(raw, args = []) {
    const id = args[0];
    const payload = args.slice(1).join(' ');
    const todoId = this.validateNumber(id, 'Todo ID');
    if (todoId === null) return;

    if (!payload) {
      this.error('Please provide schedule data');
      console.log(`Usage: ${ScheduleTodoCommand.usage}`);
      return;
    }

    const data = this.parseJSON(payload);
    if (!data) return;

    const update = {};

    if (data.estimate !== undefined) {
      const minutes = parseDuration(data.estimate);
      if (minutes === null) {
        this.error('estimate must be minutes or a duration like 1h30m');
        return;
      }
      update.estimateMinutes = minutes;
    }

    if (data.spent !== undefined) {
      const minutes = parseDuration(data.spent);
      if (minutes === null) {
        this.error('spent must be minutes or a duration like 30m');
        return;
      }
      update.spentMinutes = minutes;
    }

    if (data.due !== undefined) {
      const due = parseDueDate(data.due);
      if (!due) {
        this.error('due must be YYYY-MM-DD or an ISO date');
        return;
      }
      update.dueAt = due;
    }

    if (Object.keys(update).length === 0) {
      this.error('Provide at least one of: estimate, spent, due');
      return;
    }

    try {
      const current = await TodoService.findById(todoId);
      if (!current) {
        this.error(`Todo #${todoId} not found`);
        return;
      }

      const todo = await TodoService.setSchedule(todoId, update);
      if (!todo) {
        this.error(`Todo #${todoId} not found`);
        return;
      }

      this.success(`Schedule updated for todo #${todoId}`);
      console.log(`  Estimate: ${formatDuration(todo.estimateMinutes)}`);
      console.log(`  Spent: ${formatDuration(todo.spentMinutes)}`);
      console.log(`  Due: ${formatDueDate(todo.dueAt)}`);
    } catch (error) {
      this.reportError('Error updating schedule', error);
    }
  }
}
