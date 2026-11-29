/**
 * @fileoverview Duration and deadline parsing for todo feature
 * @module features/todos/time
 */

const MAX_MINUTES = BigInt(Number.MAX_SAFE_INTEGER);

function toSafeMinutes(value) {
  try {
    const big = BigInt(value);
    if (big <= 0n || big > MAX_MINUTES) return null;
    return Number(big);
  } catch {
    return null;
  }
}

/** Parse "90", "1h30m", "2h", "30m" into integer minutes. */
export function parseDuration(value) {
  if (value === undefined || value === null || value === '') return null;

  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string') return null;

  const raw = value.trim().toLowerCase();
  if (!raw) return null;

  const compact = raw.replace(/\s+/g, '');
  if (/^\d+$/.test(compact)) return toSafeMinutes(compact);

  const match = compact.match(/^(?:(\d+)h)?(?:(\d+)m)?$/);
  if (!match || (!match[1] && !match[2])) return null;

  const hours = BigInt(match[1] || 0);
  const minutes = BigInt(match[2] || 0);
  const total = hours * 60n + minutes;
  if (total <= 0n || total > MAX_MINUTES) return null;
  return Number(total);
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

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2}))?$/;

function validCalendarParts(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(2000, month - 1, day));
  probe.setUTCFullYear(year);
  return probe.getUTCFullYear() === year
    && probe.getUTCMonth() === month - 1
    && probe.getUTCDate() === day;
}

/** Strictly parse YYYY-MM-DD or an ISO timestamp into a Date. */
export function parseDueDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return null;

  const match = value.trim().match(DATE_PATTERN);
  if (!match) return null;

  const [, y, mo, d, hh, mm, ss, ms, zone] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);

  if (!validCalendarParts(year, month, day)) return null;

  const hour = hh === undefined ? 0 : Number(hh);
  const minute = mm === undefined ? 0 : Number(mm);
  const second = ss === undefined ? 0 : Number(ss);
  const millis = ms === undefined ? 0 : Number(ms.padEnd(3, '0'));

  if (hour > 23 || minute > 59 || second > 59) return null;
  if (zone && zone !== 'Z') {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) return null;
  }

  const normalized = `${y}-${mo}-${d}T${hh || '00'}:${mm || '00'}:${ss || '00'}.${ms ? ms.padEnd(3, '0') : '000'}${zone || 'Z'}`;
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
