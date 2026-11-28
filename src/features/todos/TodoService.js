import { getPrisma } from '../../lib/prisma.js';
import { isPrismaCode } from '../../utils/prismaErrors.js';

/**
 * @fileoverview TodoService - database operations for the todo feature.
 * All Prisma access for todos stays inside this module.
 * @module features/todos/TodoService
 */

const linkSelect = {
  id: true,
  title: true,
  completed: true,
};

const todoInclude = {
  note: { select: { id: true, title: true } },
  outgoingLinks: { include: { toTodo: { select: linkSelect } } },
  incomingLinks: { include: { fromTodo: { select: linkSelect } } },
};

function shape(todo) {
  if (!todo) return null;
  return {
    ...todo,
    links: [
      ...todo.outgoingLinks.map(link => ({ direction: 'out', todo: link.toTodo })),
      ...todo.incomingLinks.map(link => ({ direction: 'in', todo: link.fromTodo })),
    ],
  };
}

export const TodoService = {
  async findAll(options = {}) {
    const { noteId, completed, includeNote = true } = options;
    const where = {};
    if (noteId !== undefined) where.noteId = Number(noteId);
    if (completed !== undefined) where.completed = Boolean(completed);

    const prisma = getPrisma();
    const rows = await prisma.todo.findMany({
      where,
      include: includeNote ? todoInclude : {
        outgoingLinks: todoInclude.outgoingLinks,
        incomingLinks: todoInclude.incomingLinks,
      },
      orderBy: [{ completed: 'asc' }, { dueAt: 'asc' }, { id: 'desc' }],
    });
    return rows.map(shape);
  },

  async findById(id) {
    const prisma = getPrisma();
    const todo = await prisma.todo.findFirst({
      where: { id: Number(id) },
      include: todoInclude,
    });
    return shape(todo);
  },

  async create(data) {
    const prisma = getPrisma();
    const todo = await prisma.todo.create({
      data: {
        title: data.title,
        noteId: Number(data.noteId),
        estimateMinutes: data.estimateMinutes ?? null,
        spentMinutes: data.spentMinutes ?? null,
        dueAt: data.dueAt ?? null,
      },
      include: todoInclude,
    });
    return shape(todo);
  },

  async update(id, data) {
    const prisma = getPrisma();
    try {
      const todo = await prisma.todo.update({
        where: { id: Number(id) },
        data,
        include: todoInclude,
      });
      return shape(todo);
    } catch (error) {
      if (isPrismaCode(error, 'P2025')) return null;
      throw error;
    }
  },

  async toggleCompleted(id) {
    const prisma = getPrisma();
    const rows = await prisma.$queryRaw`
      UPDATE "Todo"
      SET "completed" = NOT "completed", "updatedAt" = NOW()
      WHERE "id" = ${Number(id)}
      RETURNING "id", "title", "completed", "noteId", "estimateMinutes", "spentMinutes", "dueAt"
    `;
    const todo = rows[0];
    if (!todo) return null;
    return this.findById(todo.id);
  },

  async move(id, noteId) {
    return this.update(id, { noteId: Number(noteId) });
  },

  async setSchedule(id, data) {
    return this.update(id, data);
  },

  async delete(id) {
    const prisma = getPrisma();
    try {
      await prisma.todo.delete({ where: { id: Number(id) } });
      return true;
    } catch (error) {
      if (isPrismaCode(error, 'P2025')) return false;
      throw error;
    }
  },

  async link(fromTodoId, toTodoId) {
    const from = Number(fromTodoId);
    const to = Number(toTodoId);
    if (from === to) throw new Error('A todo cannot be linked to itself');

    const prisma = getPrisma();
    try {
      return await prisma.todoLink.create({
        data: { fromTodoId: from, toTodoId: to },
      });
    } catch (error) {
      if (isPrismaCode(error, 'P2002')) throw new Error('Link already exists');
      if (isPrismaCode(error, 'P2003')) throw new Error('Todo not found');
      throw error;
    }
  },

  async unlink(fromTodoId, toTodoId) {
    const prisma = getPrisma();
    const result = await prisma.todoLink.deleteMany({
      where: {
        fromTodoId: Number(fromTodoId),
        toTodoId: Number(toTodoId),
      },
    });
    return result.count > 0;
  },

  async getBoard() {
    const prisma = getPrisma();
    const notes = await prisma.note.findMany({
      include: {
        category: true,
        todos: {
          include: todoInclude,
          orderBy: [{ completed: 'asc' }, { dueAt: 'asc' }, { id: 'desc' }],
        },
      },
      orderBy: { id: 'desc' },
    });
    return notes.map(note => ({
      ...note,
      todos: note.todos.map(shape),
    }));
  },
};
