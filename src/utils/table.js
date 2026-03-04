/**
 * @fileoverview Custom table renderer (like cli-table3)
 * Pure JS implementation without dependencies
 * @module utils/table
 */

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

/**
 * Get string length without ANSI codes
 * @param {string} str 
 * @returns {number}
 */
function getLength(str) {
  return str.replace(/\x1b\[[0-9;]*m/g, '').length;
}

/**
 * Pad string to specific length
 * @param {string} str 
 * @param {number} len 
 * @param {boolean} right 
 * @returns {string}
 */
function pad(str, len, right = false) {
  const visualLen = getLength(str);
  const padding = len - visualLen;
  if (padding <= 0) return str;
  return right ? str + ' '.repeat(padding) : ' '.repeat(padding) + str;
}

/**
 * Create horizontal line for table
 * @param {number[]} widths 
 * @returns {string}
 */
function makeLine(widths) {
  const corners = {
    tl: '┌',
    tr: '┐',
    bl: '└',
    br: '┘',
    h: '─',
    t: '┬',
    b: '┴',
  };
  
  const parts = widths.map(w => corners.h.repeat(w + 2));
  return corners.tl + parts.join(corners.t) + corners.tr;
}

/**
 * Create separator line
 * @param {number[]} widths 
 * @returns {string}
 */
function makeSeparator(widths) {
  const parts = widths.map(w => '─'.repeat(w + 2));
  return '├' + parts.join('┼') + '┤';
}

/**
 * Render data as ASCII table
 * @param {Array<Object>|Array<Array>} data - Data to render
 * @param {Object} options - Render options
 * @param {string[]} [options.columns] - Column order
 * @param {Object} [options.colors] - Color functions per column
 * @returns {string} Formatted table string
 */
export function table(data, options = {}) {
  if (!Array.isArray(data) || data.length === 0) {
    return 'No data to display';
  }

  const { columns = null, colors = {} } = options;
  
  // Determine columns
  let colNames;
  if (columns) {
    colNames = columns;
  } else if (typeof data[0] === 'object' && data[0] !== null) {
    colNames = Object.keys(data[0]);
  } else {
    colNames = ['Value'];
  }

  // Calculate column widths
  const widths = colNames.map(name => Math.max(getLength(name), 5));
  
  // Convert data to rows and find max widths
  const rows = data.map(item => {
    if (typeof item === 'object' && item !== null) {
      return colNames.map(name => {
        const val = item[name];
        return val !== undefined && val !== null ? String(val) : '';
      });
    }
    return [String(item)];
  });

  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      widths[i] = Math.max(widths[i], getLength(row[i]));
    }
  }

  // Build table
  const lines = [];
  
  // Header
  lines.push(makeLine(widths));
  
  const headerCells = colNames.map((name, i) => {
    const cell = pad(` ${ANSI.bold}${name}${ANSI.reset} `, widths[i], true);
    return cell;
  });
  lines.push('│' + headerCells.join('│') + '│');
  lines.push(makeSeparator(widths));

  // Rows
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const cells = row.map((cell, i) => {
      let formatted = cell;
      if (colors[i]) {
        formatted = colors[i](cell);
      }
      return pad(` ${formatted} `, widths[i], true);
    });
    lines.push('│' + cells.join('│') + '│');
    
    // Add separator after last row or every 10 rows
    if (r === rows.length - 1 || (r + 1) % 10 === 0) {
      if (r !== rows.length - 1) {
        lines.push(makeSeparator(widths));
      }
    }
  }

  // Footer
  lines.push(makeLine(widths));

  return lines.join('\n');
}

/**
 * Render data as table with logging
 * @param {Array} data 
 * @param {Object} options 
 */
export function printTable(data, options = {}) {
  console.log(table(data, options));
}

/**
 * Create a simple key-value list
 * @param {Object} obj - Object with key-value pairs
 * @param {string} [title] - Optional title
 * @returns {string}
 */
export function list(obj, title) {
  if (!obj || typeof obj !== 'object') {
    return 'No data';
  }

  const entries = Object.entries(obj);
  
  if (entries.length === 0) {
    return 'No data';
  }

  const lines = [];
  
  if (title) {
    lines.push(`${ANSI.bold}${title}${ANSI.reset}`);
    lines.push('');
  }

  const maxKeyLen = Math.max(...entries.map(([k]) => k.length));

  for (const [key, value] of entries) {
    const paddedKey = pad(key, maxKeyLen, false);
    lines.push(`  ${ANSI.cyan}${paddedKey}${ANSI.reset} : ${value}`);
  }

  return lines.join('\n');
}
