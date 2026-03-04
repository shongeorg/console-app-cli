import { getPrisma } from '../lib/prisma.js';
import { table } from '../utils/table.js';
import { dd } from '../utils/dd.js';

/**
 * @fileoverview BaseCommand - Base class for all commands
 * Provides common functionality and interface
 * @module commands/BaseCommand
 */

export class BaseCommand {
  /**
   * Command name (must be overridden)
   * @type {string}
   */
  static get name() {
    return 'base';
  }

  /**
   * Command description (must be overridden)
   * @type {string}
   */
  static get description() {
    return 'Base command';
  }

  /**
   * Command usage (must be overridden)
   * @type {string}
   */
  static get usage() {
    return '';
  }

  /**
   * Command aliases (optional)
   * @type {string[]}
   */
  static get aliases() {
    return [];
  }

  /**
   * Execute the command
   * @param {string[]} args - Command arguments
   * @returns {Promise<any>}
   */
  async execute(...args) {
    throw new Error('execute() must be implemented in child class');
  }

  /**
   * Get Prisma client
   * @protected
   * @returns {PrismaClient}
   */
  get prisma() {
    return getPrisma();
  }

  /**
   * Print table to console
   * @protected
   * @param {Array} data - Data to render
   * @param {Object} options - Table options
   */
  printTable(data, options = {}) {
    console.log(table(data, options));
  }

  /**
   * Print data with dd
   * @protected
   * @param {...any} data - Data to dump
   */
  dump(...data) {
    dd(...data).log();
  }

  /**
   * Print error message
   * @protected
   * @param {string} message - Error message
   */
  error(message) {
    dd.error(message);
  }

  /**
   * Print success message
   * @protected
   * @param {string} message - Success message
   */
  success(message) {
    dd.success(message);
  }

  /**
   * Print warning message
   * @protected
   * @param {string} message - Warning message
   */
  warn(message) {
    dd.warn(message);
  }

  /**
   * Print info message
   * @protected
   * @param {string} message - Info message
   */
  info(message) {
    dd.info(message);
  }

  /**
   * Validate that argument is a valid number
   * @protected
   * @param {string} value - Value to validate
   * @param {string} argName - Argument name for error message
   * @returns {number|null} Parsed number or null
   */
  validateNumber(value, argName = 'ID') {
    if (!value) {
      this.error(`Please provide ${argName.toLowerCase()}`);
      return null;
    }
    
    const num = Number(value);
    if (!Number.isInteger(num)) {
      this.error(`${argName} must be a valid number`);
      return null;
    }
    
    return num;
  }

  /**
   * Parse JSON string safely
   * @protected
   * @param {string} str - JSON string
   * @returns {Object|null} Parsed object or null
   */
  parseJSON(str) {
    try {
      return JSON.parse(str);
    } catch {
      this.error('Invalid JSON format');
      return null;
    }
  }

  /**
   * Get required fields from object
   * @protected
   * @param {Object} obj - Source object
   * @param {string[]} fields - Required field names
   * @returns {Object|null} Object with fields or null
   */
  getRequiredFields(obj, fields) {
    const missing = fields.filter(f => !obj[f]);
    
    if (missing.length > 0) {
      this.error(`Missing required fields: ${missing.join(', ')}`);
      return null;
    }
    
    return fields.reduce((acc, field) => {
      acc[field] = obj[field];
      return acc;
    }, {});
  }
}
