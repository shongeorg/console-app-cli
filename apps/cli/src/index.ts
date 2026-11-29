import { getCommand, getCommandsInfo } from "./commands";
import { LabApiClient } from "./lib/api";
import { formatError } from "./lib/errors";
import { createInputController } from "./lib/input";
import { createShutdownController } from "./lib/shutdown";
import { createCommandCompleter } from "./utils/completion";
import { dd } from "./utils/dd";
import { loadHistory, saveToHistory } from "./utils/history";

const client = new LabApiClient();
const commandInfo = getCommandsInfo();
let history = loadHistory();
let exitRequested = false;

const lifecycle = createShutdownController({
  closeInput: () => input?.close(),
});

let input: ReturnType<typeof createInputController> | undefined;

async function dispatch(line: string): Promise<number> {
  const trimmed = line.trim();
  if (!trimmed) return 0;

  const [rawName, ...rest] = trimmed.split(/\s+/);
  const name = (rawName ?? "").replace(/^["']|["']$/g, "");
  const argsString = rest.join(" ");
  const args = argsString ? argsString.split(/\s+/) : [];

  try {
    const Command = getCommand(name);
    if (!Command) {
      dd.error(`Unknown command: ${name}`);
      dd.hint("Type 'help' for available commands");
      return 1;
    }

    const result = await new Command().execute(args, argsString, {
      client,
      commands: commandInfo,
      history,
      requestExit: () => {
        exitRequested = true;
      },
    });
    return typeof result === "number" ? result : 0;
  } catch (error) {
    dd.error(formatError(error, "Command failed"));
    dd.debug(error instanceof Error ? (error.stack ?? "") : String(error));
    return 1;
  }
}

async function runInteractive(): Promise<void> {
  const tokens = commandInfo.flatMap((command) => [command.name, ...command.aliases]);
  const io = createInputController({
    prompt: " \x1b[36mlab>\x1b[0m ",
    completer: createCommandCompleter(tokens),
  });
  input = io;

  dd.heading("Distributed Systems Lab CLI");
  dd.hint("Type 'help' for commands, 'exit' to quit");
  if (history.length > 0) dd.debug(`History loaded: ${history.length} commands`);
  console.log();

  const handleSigint = (): void => {
    if (lifecycle.isShuttingDown()) return;
    console.log();
    void lifecycle.shutdown({ code: 130, reason: "SIGINT" });
  };

  let pending: Promise<void> = Promise.resolve();
  io.onLine((line) => {
    pending = pending.then(async () => {
      if (lifecycle.isShuttingDown()) return;
      const trimmed = line.trim();
      if (!trimmed) {
        io.prompt();
        return;
      }

      if (saveToHistory(trimmed)) history = [...history, trimmed].slice(-1000);
      const code = await dispatch(trimmed);
      if (code !== 0) dd.warn(`Command exited with code ${code}`);
      if (exitRequested) {
        await lifecycle.shutdown({ reason: "exit" });
        return;
      }
      io.prompt();
    });
  });

  io.rl.on("SIGINT", handleSigint);
  process.on("SIGINT", handleSigint);
  process.on("SIGTERM", () => {
    if (lifecycle.isShuttingDown()) return;
    void lifecycle.shutdown({ code: 143, reason: "SIGTERM" });
  });
  process.on("uncaughtException", (error) => {
    if (lifecycle.isShuttingDown()) return;
    void lifecycle.shutdown({ code: 1, reason: "uncaughtException", error });
  });
  process.on("unhandledRejection", (error) => {
    if (lifecycle.isShuttingDown()) return;
    void lifecycle.shutdown({ code: 1, reason: "unhandledRejection", error });
  });
  io.onClose(() => {
    pending = pending.then(async () => {
      if (lifecycle.isShuttingDown()) return;
      console.log();
      await lifecycle.shutdown({ reason: "close" });
    });
  });

  io.prompt();
}

const oneShotLine = process.argv.slice(2).join(" ");
if (oneShotLine.trim()) {
  const code = await dispatch(oneShotLine);
  if (exitRequested) await lifecycle.shutdown({ reason: "exit" });
  process.exitCode = code;
} else {
  await runInteractive();
}
