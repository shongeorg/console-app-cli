import { getPrisma } from '../lib/prisma.js';
import { table } from '../utils/table.js';
import { dd } from '../utils/dd.js';
import { formatError, logDevDetails } from '../utils/errors.js';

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
    if (value === undefined || value === null ||
        (typeof value === 'string' && value.trim() === '')) {
      this.error(`Please provide ${argName.toLowerCase()}`);
      return null;
    }

    if (typeof value !== 'string' && typeof value !== 'number') {
      this.error(`${argName} must be a valid number`);
      return null;
    }

    const num = Number(value);
    if (!Number.isSafeInteger(num) || num <= 0) {
      this.error(`${argName} must be a valid number`);
      return null;
    }

    return num;
  }

  /**
   * Validate that a value is a non-empty string
   * @protected
   * @param {*} value - Value to validate
   * @param {string} fieldName - Field name for error message
   * @returns {string|null} Trimmed string or null
   */
  validateString(value, fieldName) {
    if (typeof value !== 'string' || !value.trim()) {
      this.error(`${fieldName} must be a non-empty string`);
      return null;
    }

    return value.trim();
  }

  /**
   * Reject unexpected arguments for commands that take none
   * @protected
   * @param {string} args - Remaining command line
   * @param {string} usage - Expected usage
   * @returns {boolean} True when no unexpected arguments remain
   */
  ensureNoArguments(args, usage) {
    if (args === undefined || String(args).trim() === '') return true;

    this.warn(`Unexpected argument(s): ${String(args).trim()}`);
    console.log(`Usage: ${usage}`);
    return false;
  }

  /**
   * Report an error without leaking connection URLs, credentials or stack traces
   * @protected
   * @param {string} context - User-facing operation name
   * @param {*} error - Caught error
   */
  reportError(context, error) {
    this.error(formatError(error, context));
    logDevDetails(error);
  }

  /**
   * Parse JSON string safely
   * @protected
   * @param {string} str - JSON string
   * @returns {Object|null} Parsed object or null
   */
  parseJSON(str) {
    let parsed;

    try {
      parsed = JSON.parse(str);
    } catch {
      this.error('Invalid JSON format');
      return null;
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.error('Expected a JSON object');
      return null;
    }

    return parsed;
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
