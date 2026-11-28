import { getPrisma } from '../lib/prisma.js';
import { isPrismaCode } from '../utils/prismaErrors.js';

/**
 * @fileoverview CategoryService - Database operations for categories
 * Pure business logic layer
 * @module services/CategoryService
 */

export const CategoryService = {
  /**
   * Find all categories with optional filters
   * @param {Object} options - Query options
   * @param {boolean} [options.includeNotes] - Include notes relation
   * @param {boolean} [options.withNotesCount] - Include notes count
   * @returns {Promise<Array>} Array of categories
   */
  async findAll(options = {}) {
    const { 
      includeNotes = false, 
      withNotesCount = false 
    } = options;

    const prisma = getPrisma();
    
    const include = {};
    const select = {};

    if (includeNotes) {
      include.notes = true;
    }

    if (withNotesCount) {
      select._count = { select: { notes: true } };
      select.id = true;
      select.name = true;
    }

    const query = includeNotes ? { include } : (withNotesCount ? { select } : {});

    return prisma.category.findMany({
      ...query,
      orderBy: { id: 'asc' },
    });
  },

  /**
   * Find category by ID
   * @param {number} id - Category ID
   * @param {boolean} [includeNotes] - Include notes relation
   * @returns {Promise<Object|null>} Category or null
   */
  async findById(id, includeNotes = false) {
    const prisma = getPrisma();
    return prisma.category.findFirst({
      where: { id: Number(id) },
      include: {
        notes: includeNotes,
      },
    });
  },

  /**
   * Create new category
   * @param {string} name - Category name
   * @returns {Promise<Object>} Created category
   */
  async create(name) {
    const prisma = getPrisma();
    return prisma.category.create({
      data: { name },
    });
  },

  /**
   * Update category
   * @param {number} id - Category ID
   * @param {string} name - New name
   * @returns {Promise<Object|null>} Updated category or null
   */
  async update(id, name) {
    const prisma = getPrisma();

    try {
      return await prisma.category.update({
        where: { id: Number(id) },
        data: { name },
      });
    } catch (error) {
      if (isPrismaCode(error, 'P2025')) return null;
      throw error;
    }
  },

  /**
   * Delete category
   * @param {number} id - Category ID
   * @returns {Promise<boolean>} True if deleted, false if not found; throws if notes exist
   */
  async delete(id) {
    const prisma = getPrisma();

    try {
      await prisma.category.delete({
        where: { id: Number(id) },
      });
      return true;
    } catch (error) {
      if (isPrismaCode(error, 'P2025')) return false;
      // The foreign key is the authoritative guard: notes added after a
      // pre-check can no longer slip through the delete.
      if (isPrismaCode(error, 'P2003')) {
        throw new Error('Cannot delete category with notes');
      }
      throw error;
    }
  },

  /**
   * Get categories with notes count
   * @returns {Promise<Array>} Categories with count
   */
  async getWithNotesCount() {
    const prisma = getPrisma();
    const categories = await prisma.category.findMany({
      include: {
        _count: {
          select: { notes: true },
        },
      },
      orderBy: { id: 'asc' },
    });

    return categories.map(cat => ({
      id: cat.id,
      name: cat.name,
      notesCount: cat._count.notes,
    }));
  },
};
