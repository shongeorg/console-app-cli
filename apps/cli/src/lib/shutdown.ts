export type ShutdownOptions = {
  code?: number;
  reason?: string;
  error?: unknown;
};

export type ShutdownController = {
  shutdown(options?: ShutdownOptions): Promise<void>;
  isShuttingDown(): boolean;
};

export function createShutdownController({
  closeInput,
}: {
  closeInput: () => void;
}): ShutdownController {
  let shuttingDown = false;

  return {
    isShuttingDown(): boolean {
      return shuttingDown;
    },
    async shutdown(options: ShutdownOptions = {}): Promise<void> {
      if (shuttingDown) return;
      shuttingDown = true;
      closeInput();
      if (options.error) {
        console.error(`Fatal (${options.reason ?? "error"}):`, options.error);
      } else if (options.reason && options.reason !== "close") {
        console.log(`Shutting down (${options.reason})`);
      }
      process.exit(options.code ?? 0);
    },
  };
}
