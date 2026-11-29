import { getPrisma } from '../lib/prisma.js';
import { isPrismaCode } from '../utils/prismaErrors.js';

/**
 * @fileoverview NoteService - Database operations for notes
 * Pure business logic layer
 * @module services/NoteService
 */

export const NoteService = {
  /**
   * Find all notes with optional filters
   * @param {Object} options - Query options
   * @param {number} [options.categoryId] - Filter by category
   * @param {boolean} [options.archived] - Filter by archived status
   * @param {string} [options.search] - Search in title/content
   * @param {boolean} [options.includeCategory] - Include category relation
   * @param {boolean} [options.includeTodos] - Include todos relation
   * @returns {Promise<Array>} Array of notes
   */
  async findAll(options = {}) {
    const { 
      categoryId, 
      archived, 
      search, 
      includeCategory = true,
      includeTodos = false,
    } = options;

    const where = {};

    if (categoryId !== undefined) {
      where.categoryId = categoryId;
    }

    if (archived !== undefined) {
      where.archived = archived;
    }

    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { content: { contains: search, mode: 'insensitive' } },
      ];
    }

    const prisma = getPrisma();
    return prisma.note.findMany({
      where,
      include: {
        category: includeCategory,
        ...(includeTodos ? { todos: { orderBy: { id: 'asc' } } } : {}),
      },
      orderBy: { id: 'desc' },
    });
  },

  /**
   * Find note by ID
   * @param {number} id - Note ID
   * @param {boolean} [includeCategory] - Include category relation
   * @param {boolean} [includeTodos] - Include todos relation
   * @returns {Promise<Object|null>} Note or null
   */
  async findById(id, includeCategory = true, includeTodos = false) {
    const prisma = getPrisma();
    return prisma.note.findFirst({
      where: { id: Number(id) },
      include: {
        category: includeCategory,
        ...(includeTodos ? { todos: { orderBy: { id: 'asc' } } } : {}),
      },
    });
  },

  /**
   * Find note by ID with its todos
   * @param {number} id - Note ID
   * @returns {Promise<Object|null>} Note with `todos` or null
   */
  async findWithTodos(id) {
    return NoteService.findById(id, true, true);
  },

  /**
   * Create new note
   * @param {Object} data - Note data
   * @param {string} data.title - Note title
   * @param {string} data.content - Note content
   * @param {number} data.categoryId - Category ID
   * @returns {Promise<Object>} Created note
   */
  async create({ title, content, categoryId }) {
    const prisma = getPrisma();
    return prisma.note.create({
      data: {
        title,
        content,
        categoryId: Number(categoryId),
      },
      include: {
        category: true,
      },
    });
  },

  /**
   * Update note
   * @param {number} id - Note ID
   * @param {Object} data - Data to update
   * @param {string} [data.title] - New title
   * @param {string} [data.content] - New content
   * @param {number} [data.categoryId] - New category ID
   * @param {boolean} [data.archived] - Archived status
   * @returns {Promise<Object|null>} Updated note or null
   */
  async update(id, data) {
    const prisma = getPrisma();

    try {
      return await prisma.note.update({
        where: { id: Number(id) },
        data,
        include: {
          category: true,
        },
      });
    } catch (error) {
      // P2025 means the row disappeared between lookup and mutation (or never
      // existed). Preserve the historical `null` result for callers.
      if (isPrismaCode(error, 'P2025')) return null;
      throw error;
    }
  },

  /**
   * Delete note
   * @param {number} id - Note ID
   * @returns {Promise<boolean>} True if deleted, false if not found
   */
  async delete(id) {
    const prisma = getPrisma();

    try {
      await prisma.note.delete({
        where: { id: Number(id) },
      });
      return true;
    } catch (error) {
      if (isPrismaCode(error, 'P2025')) return false;
      throw error;
    }
  },

  /**
   * Toggle archived status
   * @param {number} id - Note ID
   * @returns {Promise<Object|null>} Updated note or null
   */
  async toggleArchive(id) {
    const prisma = getPrisma();

    // Prisma has no boolean toggle primitive; a single SQL UPDATE avoids the
    // read-modify-write race where two toggles could compute the same value.
    const rows = await prisma.$queryRaw`
      UPDATE "Note"
      SET "archived" = NOT "archived"
      WHERE "id" = ${Number(id)}
      RETURNING "id", "title", "content", "archived", "categoryId"
    `;

    const note = rows[0];
    if (!note) return null;

    const category = await prisma.category.findUnique({
      where: { id: note.categoryId },
    });

    return { ...note, category };
  },

  /**
   * Get notes statistics
   * @returns {Promise<Object>} Stats object
   */
  async getStats() {
    const prisma = getPrisma();

    // Count on the server instead of loading note rows just to tally them.
    const [total, archived, grouped] = await Promise.all([
      prisma.note.count(),
      prisma.note.count({ where: { archived: true } }),
      prisma.note.groupBy({
        by: ['categoryId'],
        _count: { _all: true },
      }),
    ]);

    const active = total - archived;
    const byCategory = {};
    for (const group of grouped) {
      byCategory[group.categoryId] = group._count._all;
    }

    return { total, archived, active, byCategory };
  },
};
