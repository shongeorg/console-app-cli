/**
 * @fileoverview Loading spinner animation
 * Pure JS implementation without dependencies
 * @module utils/spinner
 */

const ANSI = {
  hide: '\x1b[?25l',
  show: '\x1b[?25h',
  clear: '\x1b[2K',
  reset: '\x1b[0m',
  blue: '\x1b[34m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  bold: '\x1b[1m',
};

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/**
 * Spinner class for loading animations
 */
export class Spinner {
  constructor(options = {}) {
    this.message = options.message || 'Loading...';
    this.interval = options.interval || 80;
    this.stream = options.stream || process.stdout;
    this.spinnerIndex = 0;
    this.timer = null;
    this.isSpinning = false;
  }

  /**
   * Start spinning
   * @returns {Spinner} this
   */
  start() {
    if (this.isSpinning) return this;
    
    this.isSpinning = true;
    this.spinnerIndex = 0;
    this.stream.write(ANSI.hide);
    
    this.timer = setInterval(() => {
      this.tick();
    }, this.interval);
    
    return this;
  }

  /**
   * Stop spinning
   * @param {string} [finalMessage] - Optional final message
   * @returns {Spinner} this
   */
  stop(finalMessage) {
    if (!this.isSpinning) return this;
    
    clearInterval(this.timer);
    this.isSpinning = false;
    this.stream.write(ANSI.show);
    this.stream.write(ANSI.clear + '\r');
    
    if (finalMessage) {
      this.stream.write(finalMessage + '\n');
    }
    
    return this;
  }

  /**
   * Stop with success indicator
   * @param {string} [message] - Success message
   * @returns {Spinner} this
   */
  succeed(message) {
    return this.stop(`${ANSI.green}✔${ANSI.reset} ${message || 'Done'}`);
  }

  /**
   * Stop with error indicator
   * @param {string} [message] - Error message
   * @returns {Spinner} this
   */
  fail(message) {
    return this.stop(`${ANSI.bold}${ANSI.yellow}✖${ANSI.reset} ${message || 'Failed'}`);
  }

  /**
   * Update spinner message
   * @param {string} message 
   * @returns {Spinner} this
   */
  update(message) {
    this.message = message;
    return this;
  }

  /**
   * Render one frame
   * @private
   */
  tick() {
    const frame = FRAMES[this.spinnerIndex % FRAMES.length];
    this.spinnerIndex++;
    
    const line = `${ANSI.blue}${frame}${ANSI.reset} ${this.message}`;
    this.stream.write(ANSI.clear + '\r' + line);
  }
}

/**
 * Run async function with spinner
 * @param {Function} fn - Async function to run
 * @param {Object} options - Spinner options
 * @returns {Promise<any>} Result of fn
 */
export async function withSpinner(fn, options = {}) {
  const spinner = new Spinner(options);
  spinner.start();
  
  try {
    const result = await fn();
    spinner.succeed(options.success || 'Completed');
    return result;
  } catch (error) {
    spinner.fail(options.error || error.message);
    throw error;
  }
}
