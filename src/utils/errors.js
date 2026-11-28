/**
 * @fileoverview Safe error messages for CLI output
 * @module utils/errors
 */

const CONNECTION_URL = /\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s"'<>]+/g;
const SECRET_VALUE = /(password|passwd|secret|api[_-]?key|token)\s*[=:]\s*["']?[^"'\s,;)]+/gi;

/** Remove URLs and credential-like values from an error message. */
export function sanitizeErrorMessage(error) {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const firstLine = raw.split(/\r?\n/, 1)[0];

  return firstLine
    .replace(CONNECTION_URL, '<connection URL redacted>')
    .replace(SECRET_VALUE, (_match, key) => `${key}=<redacted>`)
    .trim() || 'Unknown error';
}

/** Build a one-line, user-safe error message with context. */
export function formatError(error, context = 'Error') {
  return `${context}: ${sanitizeErrorMessage(error)}`;
}

/** Keep detailed diagnostics available in development without printing secrets. */
export function logDevDetails(error) {
  if (process.env.NODE_ENV !== 'development') return;

  const details = error instanceof Error ? error.stack : String(error ?? '');
  const safe = String(details)
    .replace(CONNECTION_URL, '<connection URL redacted>')
    .replace(SECRET_VALUE, (_match, key) => `${key}=<redacted>`);

  console.error(`[dev] ${safe}`);
}
