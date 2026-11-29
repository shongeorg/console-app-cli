const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  red: "\x1b[31m",
} as const;

function paint(color: keyof typeof ANSI, message: string): void {
  console.log(`${ANSI[color]}${message}${ANSI.reset}`);
}

export const dd = {
  info(message: string): void {
    paint("blue", message);
  },
  success(message: string): void {
    paint("green", message);
  },
  warn(message: string): void {
    paint("yellow", message);
  },
  error(message: string): void {
    paint("red", message);
  },
  debug(message: string): void {
    if (process.env.FINFLOW_CLI_DEBUG === "1") paint("dim", message);
  },
  heading(message: string): void {
    paint("bold", message);
  },
  hint(message: string): void {
    paint("cyan", message);
  },
};

export { ANSI };
