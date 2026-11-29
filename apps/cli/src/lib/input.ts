import readline from "node:readline";

export type InputController = {
  readonly rl: readline.Interface;
  question(text: string): Promise<string>;
  onLine(handler: (line: string) => void): void;
  onClose(handler: () => void): void;
  prompt(): void;
  close(): void;
  isClosed(): boolean;
};

export function createInputController({
  input = process.stdin,
  output = process.stdout,
  prompt = " > ",
  completer,
}: {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  prompt?: string;
  completer?: (line: string) => [string[], string];
} = {}): InputController {
  const rl = readline.createInterface({ input, output, prompt, completer });
  let waiter: { resolve: (value: string) => void; reject: (error: Error) => void } | null = null;
  let lineHandler: ((line: string) => void) | null = null;
  let closed = false;

  rl.on("line", (line) => {
    if (waiter) {
      const current = waiter;
      waiter = null;
      current.resolve(line);
      return;
    }
    lineHandler?.(line);
  });

  rl.on("close", () => {
    closed = true;
    waiter?.reject(new Error("Input closed"));
    waiter = null;
  });

  return {
    rl,
    question(text: string): Promise<string> {
      if (closed) return Promise.reject(new Error("Input closed"));
      if (waiter) return Promise.reject(new Error("Another prompt is already active"));
      return new Promise((resolve, reject) => {
        waiter = { resolve, reject };
        output.write(text);
      });
    },
    onLine(handler: (line: string) => void): void {
      lineHandler = handler;
    },
    onClose(handler: () => void): void {
      rl.on("close", handler);
    },
    prompt(): void {
      if (!closed) rl.prompt();
    },
    close(): void {
      if (!closed) rl.close();
    },
    isClosed(): boolean {
      return closed;
    },
  };
}
