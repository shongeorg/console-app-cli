import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { formatError } from './errors.js';

/**
 * @fileoverview Command history manager (file-based, one command per line)
 * Pure JS implementation without dependencies
 * @module utils/history
 */

const DEFAULT_HISTORY_FILE = join(homedir(), '.console-app-history');
export const MAX_HISTORY = 1000;

/**
 * Get history file path. Tests and power users can override it with
 * CONSOLE_APP_HISTORY_FILE.
 * @returns {string}
 */
export function getHistoryFile() {
  return process.env.CONSOLE_APP_HISTORY_FILE || DEFAULT_HISTORY_FILE;
}

function reportHistoryError(action, error) {
  console.error(formatError(error, `History: cannot ${action}`));
}

/** Keep a damaged file recoverable instead of overwriting it blindly. */
function quarantine(file) {
  const backup = `${file}.corrupt-${Date.now()}`;
  try {
    renameSync(file, backup);
    console.error(`History: moved unreadable history to ${backup}`);
  } catch (error) {
    reportHistoryError('back up history', error);
  }
}

/**
 * Load history from file. Missing files are normal; unreadable or malformed
 * files are reported and their contents are preserved under a backup name.
 * @returns {string[]} Array of history lines (at most MAX_HISTORY)
 */
export function loadHistory() {
  const file = getHistoryFile();
  if (!existsSync(file)) {
    return [];
  }

  let buffer;
  try {
    buffer = readFileSync(file);
  } catch (error) {
    reportHistoryError('read history', error);
    return [];
  }

  let content;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    quarantine(file);
    return [];
  }

  if (content.includes('\0')) {
    quarantine(file);
    return [];
  }

  const lines = content.split(/\r?\n/).filter(line => line.trim() !== '');
  return lines.slice(-MAX_HISTORY);
}

/** Write the whole history through a temp file so readers never see a partial file. */
function writeHistory(history) {
  const file = getHistoryFile();
  mkdirSync(dirname(file), { recursive: true });

  const temp = join(dirname(file), `.${basename(file)}.tmp-${process.pid}-${Date.now()}`);
  try {
    writeFileSync(temp, history.map(line => `${line}\n`).join(''), 'utf-8');
    renameSync(temp, file);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temp file may never have been created.
    }
    throw error;
  }
}

/**
 * Save a single command to history.
 * @param {string} command - Command to save
 * @returns {boolean} True when the command was persisted
 */
export function saveToHistory(command) {
  if (typeof command !== 'string' || !command.trim()) {
    return false;
  }

  try {
    const history = loadHistory();
    const updated = [...history, command.trim()].slice(-MAX_HISTORY);
    writeHistory(updated);
    return true;
  } catch (error) {
    reportHistoryError('save history', error);
    return false;
  }
}

/**
 * Clear all history.
 * @returns {boolean} True when history was cleared
 */
export function clearHistory() {
  try {
    if (existsSync(getHistoryFile())) {
      writeHistory([]);
    }
    return true;
  } catch (error) {
    reportHistoryError('clear history', error);
    return false;
  }
}

/**
 * Get history count
 * @returns {number}
 */
export function getHistoryCount() {
  return loadHistory().length;
}

/**
 * Get recent history entries
 * @param {number} limit - Number of entries to return
 * @returns {string[]}
 */
export function getRecentHistory(limit = 10) {
  const history = loadHistory();
  return history.slice(-limit).reverse();
}

/**
 * Search history
 * @param {string} query - Search query
 * @returns {string[]} Matching history entries
 */
export function searchHistory(query) {
  if (!query) return [];

  const history = loadHistory();
  const lowerQuery = query.toLowerCase();

  return history.filter(cmd =>
    cmd.toLowerCase().includes(lowerQuery)
  );
}
