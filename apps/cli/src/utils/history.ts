import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { formatError } from "../lib/errors";

const DEFAULT_HISTORY_FILE = join(homedir(), ".console-app-cli-history");
export const MAX_HISTORY = 1000;

export function getHistoryFile(): string {
  return process.env.LAB_CLI_HISTORY_FILE || DEFAULT_HISTORY_FILE;
}

function quarantine(file: string): void {
  const backup = `${file}.corrupt-${Date.now()}`;
  try {
    renameSync(file, backup);
    console.error(`History: moved unreadable history to ${backup}`);
  } catch (error) {
    console.error(formatError(error, "History: cannot back up history"));
  }
}

export function loadHistory(): string[] {
  const file = getHistoryFile();
  if (!existsSync(file)) return [];

  let buffer: Buffer;
  try {
    buffer = readFileSync(file);
  } catch (error) {
    console.error(formatError(error, "History: cannot read history"));
    return [];
  }

  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    quarantine(file);
    return [];
  }

  if (content.includes("\0")) {
    quarantine(file);
    return [];
  }

  return content
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .slice(-MAX_HISTORY);
}

function writeHistory(history: readonly string[]): void {
  const file = getHistoryFile();
  mkdirSync(dirname(file), { recursive: true });
  const temp = join(dirname(file), `.${basename(file)}.tmp-${process.pid}-${Date.now()}`);
  try {
    writeFileSync(temp, history.map((line) => `${line}\n`).join(""), "utf8");
    renameSync(temp, file);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temp file may never have been created.
    }
    throw error;
  }
}

export function saveToHistory(command: string): boolean {
  if (!command.trim()) return false;
  try {
    const history = loadHistory();
    writeHistory([...history, command.trim()].slice(-MAX_HISTORY));
    return true;
  } catch (error) {
    console.error(formatError(error, "History: cannot save history"));
    return false;
  }
}
