import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * @fileoverview Command history manager (file-based)
 * Pure JS implementation without dependencies
 * @module utils/history
 */

const HISTORY_FILE = join(homedir(), '.console-app-history');
const MAX_HISTORY = 1000;

/**
 * Get history file path
 * @returns {string}
 */
export function getHistoryFile() {
  return HISTORY_FILE;
}

/**
 * Load history from file
 * @returns {string[]} Array of history lines
 */
export function loadHistory() {
  if (!existsSync(HISTORY_FILE)) {
    return [];
  }

  try {
    const content = readFileSync(HISTORY_FILE, 'utf-8');
    const lines = content.split('\n').filter(line => line.trim() !== '');
    
    // Return last MAX_HISTORY lines
    return lines.slice(-MAX_HISTORY);
  } catch {
    return [];
  }
}

/**
 * Save a single command to history
 * @param {string} command - Command to save
 */
export function saveToHistory(command) {
  if (!command || !command.trim()) {
    return;
  }

  const trimmed = command.trim();
  
  try {
    appendFileSync(HISTORY_FILE, trimmed + '\n', 'utf-8');
    
    // Trim history file if too large
    const history = loadHistory();
    if (history.length > MAX_HISTORY) {
      const recent = history.slice(-MAX_HISTORY);
      writeFileSync(HISTORY_FILE, recent.join('\n') + '\n', 'utf-8');
    }
  } catch {
    // Silently fail if can't write to history
  }
}

/**
 * Clear all history
 */
export function clearHistory() {
  try {
    if (existsSync(HISTORY_FILE)) {
      writeFileSync(HISTORY_FILE, '', 'utf-8');
    }
  } catch {
    // Silently fail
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
