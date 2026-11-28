import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * @fileoverview Config loader with .env validation
 * Pure JS implementation without dotenv dependency
 * @module lib/config
 */

const ANSI = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  green: '\x1b[32m',
  bold: '\x1b[1m',
};

/**
 * Parse .env file content
 * @param {string} content - Raw .env file content
 * @returns {Record<string, string>} Parsed environment variables
 */
export function parseEnvContent(content) {
  const result = {};
  const lines = content.split('\n');
  
  for (const line of lines) {
    const trimmed = line.trim();
    
    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    
    const [key, ...valueParts] = trimmed.split('=');
    if (!key || valueParts.length === 0) {
      continue;
    }
    
    const value = valueParts.join('=').replace(/^["']|["']$/g, '');
    result[key.trim()] = value;
  }
  
  return result;
}

/**
 * Load and parse .env file
 * @param {string} [path] - Optional custom path to .env file
 * @returns {Record<string, string>} Environment variables
 */
export function loadEnv(path) {
  const envPath = path || join(__dirname, '..', '..', '.env');
  
  try {
    const content = readFileSync(envPath, 'utf-8');
    return parseEnvContent(content);
  } catch (error) {
    if (error.code === 'ENOENT') {
      console.warn(`${ANSI.yellow}Warning: .env file not found${ANSI.reset}`);
      return {};
    }
    throw error;
  }
}

/**
 * Validate required environment variables
 * @param {string[]} required - Array of required variable names
 * @param {Record<string, string>} [env] - Optional env object (uses process.env by default)
 * @throws {Error} If required variables are missing
 */
export function validateEnv(required = [], env = process.env) {
  const missing = required.filter(key => !env[key]);
  
  if (missing.length > 0) {
    const errorMsg = [
      `${ANSI.red}${ANSI.bold}Missing required environment variables:${ANSI.reset}`,
      ...missing.map(key => `  - ${ANSI.yellow}${key}${ANSI.reset}`),
      `\n${ANSI.bold}Please add these to your .env file${ANSI.reset}`,
    ].join('\n');
    
    throw new Error(errorMsg);
  }
}

/**
 * Validate the database URL against the provider in prisma/schema.prisma.
 * The value itself is never included in error messages.
 * @param {*} value - DATABASE_URL value
 * @returns {URL} Parsed URL
 * @throws {Error} If missing, malformed or using another provider
 */
export function validateDatabaseUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('DATABASE_URL is not set. Add a PostgreSQL connection string to .env.');
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('DATABASE_URL is malformed. Expected a postgresql:// connection string.');
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(
      'DATABASE_URL must use the postgresql provider configured in prisma/schema.prisma.',
    );
  }

  if (!parsed.hostname || !parsed.pathname || parsed.pathname === '/') {
    throw new Error('DATABASE_URL is malformed: host and database name are required.');
  }

  return parsed;
}

/**
 * Get environment variable with fallback
 * @param {string} key - Variable name
 * @param {string} [fallback] - Fallback value
 * @param {Record<string, string>} [env] - Optional env object
 * @returns {string|undefined} Variable value or fallback
 */
export function getEnv(key, fallback, env = process.env) {
  return env[key] ?? fallback;
}

/**
 * Get required environment variable
 * @param {string} key - Variable name
 * @param {Record<string, string>} [env] - Optional env object
 * @returns {string} Variable value
 * @throws {Error} If variable is missing
 */
export function getRequiredEnv(key, env = process.env) {
  if (!env[key]) {
    throw new Error(`${ANSI.red}Required environment variable ${key} is not set${ANSI.reset}`);
  }
  return env[key];
}

/**
 * Initialize application configuration
 * @returns {Object} Configuration object
 */
export function initConfig() {
  // Load .env file
  const env = loadEnv();
  
  // Merge with process.env
  Object.assign(process.env, env);
  
  // Validate required variables and the connection string format
  validateEnv(['DATABASE_URL']);
  validateDatabaseUrl(process.env.DATABASE_URL);
  
  return {
    databaseUrl: process.env.DATABASE_URL,
    nodeEnv: getEnv('NODE_ENV', 'development'),
  };
}
