import { dd } from '../utils/dd.js';
import { formatError, logDevDetails } from '../utils/errors.js';
import { disconnectPrisma } from './prisma.js';

/**
 * @fileoverview Application-owned graceful shutdown controller.
 * The Prisma module only owns the client; process lifecycle stays at the edge.
 * @module lib/shutdown
 */

/**
 * Create a single shutdown path shared by normal exit, signals and fatal errors.
 * Repeated calls are coalesced so Prisma is disconnected at most once.
 *
 * @param {Object} [options] - Injectable collaborators (useful in tests)
 * @param {Function} [options.closeInput] - Stop accepting input
 * @param {Function} [options.disconnect] - Close the database client
 * @param {Function} [options.exit] - Terminate the process
 * @param {Function} [options.setExitCode] - Record the intended exit code
 * @param {Function} [options.reportError] - Show a fatal error to the user
 * @returns {{shutdown: Function, isShuttingDown: Function}} Shutdown controller
 */
export function createShutdownController({
  closeInput = () => {},
  disconnect = disconnectPrisma,
  exit = (code) => process.exit(code),
  setExitCode = (code) => {
    process.exitCode = code;
  },
  reportError = (error) => {
    dd.error(formatError(error, 'Fatal error'));
    logDevDetails(error);
  },
} = {}) {
  let pending = null;
  let exitCode = 0;

  const changeExitCode = (code) => {
    exitCode = code;
    setExitCode(code);
  };

  const shutdown = ({ code = 0, reason = 'shutdown', error = null } = {}) => {
    if (pending) {
      // A signal or fatal error arriving during an already running shutdown wins.
      if (Number.isInteger(code) && code > 0 && code > exitCode) {
        changeExitCode(code);
      } else if (error && exitCode === 0) {
        changeExitCode(1);
      }
      return pending;
    }

    const hasError = error !== null && error !== undefined;
    changeExitCode(Number.isInteger(code) ? code : hasError ? 1 : 0);

    pending = (async () => {
      if (hasError) reportError(error, reason);

      try {
        closeInput();
      } catch (closeError) {
        reportError(closeError, 'close input');
        changeExitCode(1);
      }

      try {
        await disconnect();
      } catch (disconnectError) {
        reportError(disconnectError, 'disconnect');
        changeExitCode(1);
      }

      exit(exitCode);
    })();

    return pending;
  };

  return {
    shutdown,
    isShuttingDown: () => pending !== null,
  };
}
