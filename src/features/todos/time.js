/**
 * @fileoverview Duration and deadline parsing for todo feature
 * @module features/todos/time
 */

/** Parse "90", "1h30m", "2h", "30m" into integer minutes. */
export function parseDuration(value) {
  if (value === undefined || value === null || value === '') return null;

  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string') return null;

  const raw = value.trim().toLowerCase();
  if (!raw) return null;

  if (/^\d+$/.test(raw)) {
    const minutes = Number(raw);
    return minutes > 0 ? minutes : null;
  }

  const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?$/);
  if (!match || (!match[1] && !match[2])) return null;

  const minutes = (Number(match[1] || 0) * 60) + Number(match[2] || 0);
  return minutes > 0 ? minutes : null;
}

/** Render minutes back into a compact human-readable duration. */
export function formatDuration(minutes) {
  if (minutes === undefined || minutes === null) return '-';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours}h${rest}m`;
  if (hours) return `${hours}h`;
  return `${rest}m`;
}

/** Parse YYYY-MM-DD or an ISO timestamp into a Date. */
export function parseDueDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return null;

  const raw = value.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Format a stored deadline for CLI output. */
export function formatDueDate(value) {
  if (!value) return '-';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toISOString().slice(0, 16).replace('T', ' ') + 'Z';
}
