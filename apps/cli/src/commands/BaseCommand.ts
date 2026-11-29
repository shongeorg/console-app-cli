import { randomUUID } from "node:crypto";
import type { FinFlowApiClient } from "../lib/api";
import { errorIssues, formatError } from "../lib/errors";
import { dd } from "../utils/dd";
import { type TableOptions, table } from "../utils/table";

export type CommandInfo = {
  name: string;
  description: string;
  usage: string;
  aliases: readonly string[];
};

export type CommandContext = {
  client: FinFlowApiClient;
  commands: readonly CommandInfo[];
  history: readonly string[];
  requestExit: () => void;
};

export type CommandClass = {
  readonly name: string;
  readonly description: string;
  readonly usage: string;
  readonly aliases: readonly string[];
  new (): BaseCommand;
};

export abstract class BaseCommand {
  static readonly name: string = "base";
  static readonly description: string = "Base command";
  static readonly usage: string = "";
  static readonly aliases: readonly string[] = [];

  abstract execute(
    args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined>;

  protected printTable(
    data: readonly (Readonly<Record<string, unknown>> | readonly unknown[])[],
    options: TableOptions = {},
  ): void {
    console.log(table(data, options));
  }

  protected success(message: string): void {
    dd.success(message);
  }

  protected error(message: string): void {
    dd.error(message);
  }

  protected info(message: string): void {
    dd.info(message);
  }

  protected warn(message: string): void {
    dd.warn(message);
  }

  protected parseJson(raw: string): Record<string, unknown> | null {
    if (!raw.trim()) {
      this.error("Please provide a JSON object");
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.error("Invalid JSON format");
      return null;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      this.error("Expected a JSON object");
      return null;
    }
    return parsed as Record<string, unknown>;
  }

  protected reportValidation(error: unknown): void {
    for (const issue of errorIssues(error)) this.error(issue);
  }

  protected reportError(context: string, error: unknown): void {
    this.error(formatError(error, context));
    dd.debug(error instanceof Error ? (error.stack ?? "") : String(error));
  }

  protected requireArg(args: readonly string[], index: number, label: string): string | null {
    const value = args[index]?.trim();
    if (!value) {
      this.error(`${label} is required`);
      return null;
    }
    return value;
  }

  protected requireString(value: unknown, field: string): string | null {
    if (typeof value !== "string" || !value.trim()) {
      this.error(`${field} must be a non-empty string`);
      return null;
    }
    return value.trim();
  }

  protected idempotencyKey(explicit: unknown): string {
    return typeof explicit === "string" && explicit.trim()
      ? explicit.trim()
      : `cli-${randomUUID()}`;
  }

  protected correlationId(explicit: unknown): string {
    return typeof explicit === "string" && explicit.trim()
      ? explicit.trim()
      : `cli-${randomUUID()}`;
  }
}
