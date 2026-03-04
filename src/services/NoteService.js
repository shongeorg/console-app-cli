import { getPrisma } from '../lib/prisma.js';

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
   * @returns {Promise<Array>} Array of notes
   */
  async findAll(options = {}) {
    const { 
      categoryId, 
      archived, 
      search, 
      includeCategory = true 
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
      },
      orderBy: { id: 'desc' },
    });
  },

  /**
   * Find note by ID
   * @param {number} id - Note ID
   * @param {boolean} [includeCategory] - Include category relation
   * @returns {Promise<Object|null>} Note or null
   */
  async findById(id, includeCategory = true) {
    const prisma = getPrisma();
    return prisma.note.findFirst({
      where: { id: Number(id) },
      include: {
        category: includeCategory,
      },
    });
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
    const existing = await this.findById(id, false);
    if (!existing) {
      return null;
    }

    return prisma.note.update({
      where: { id: Number(id) },
      data,
      include: {
        category: true,
      },
    });
  },

  /**
   * Delete note
   * @param {number} id - Note ID
   * @returns {Promise<boolean>} True if deleted, false if not found
   */
  async delete(id) {
    const prisma = getPrisma();
    const existing = await this.findById(id, false);
    if (!existing) {
      return false;
    }

    await prisma.note.delete({
      where: { id: Number(id) },
    });
    return true;
  },

  /**
   * Toggle archived status
   * @param {number} id - Note ID
   * @returns {Promise<Object|null>} Updated note or null
   */
  async toggleArchive(id) {
    const note = await this.findById(id, false);
    if (!note) {
      return null;
    }

    const prisma = getPrisma();
    return prisma.note.update({
      where: { id: Number(id) },
      data: { archived: !note.archived },
      include: { category: true },
    });
  },

  /**
   * Get notes statistics
   * @returns {Promise<Object>} Stats object
   */
  async getStats() {
    const prisma = getPrisma();
    const allNotes = await prisma.note.findMany({
      select: { archived: true, categoryId: true },
    });

    const total = allNotes.length;
    const archived = allNotes.filter(n => n.archived).length;
    const active = total - archived;

    // Count by category
    const byCategory = {};
    for (const note of allNotes) {
      byCategory[note.categoryId] = (byCategory[note.categoryId] || 0) + 1;
    }

    return { total, archived, active, byCategory };
  },
};
