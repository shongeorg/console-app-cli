import { dd } from "../utils/dd";
import { BaseCommand, type CommandContext } from "./BaseCommand";

export class HelpCommand extends BaseCommand {
  static readonly name = "help";
  static readonly description = "Show available commands";
  static readonly usage = "help [command]";
  static readonly aliases = ["h", "?"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const filter = args[0]?.toLowerCase();
    const rows = ctx.commands
      .filter(
        (command) => !filter || command.name.includes(filter) || command.aliases.includes(filter),
      )
      .map((command) => ({
        Command: command.name,
        Aliases: command.aliases.join(", ") || "-",
        Usage: command.usage,
        Description: command.description,
      }));
    if (rows.length === 0) {
      this.error(`Unknown command: ${args[0]}`);
      return 1;
    }
    this.printTable(rows);
  }
}

export class HistoryCommand extends BaseCommand {
  static readonly name = "history";
  static readonly description = "Show command history";
  static readonly usage = "history";
  static readonly aliases = ["hist"] as const;

  async execute(
    _args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    if (ctx.history.length === 0) {
      this.info("No history yet");
      return;
    }
    this.printTable(ctx.history.map((line, index) => ({ "#": index + 1, Command: line })));
  }
}

export class ExitCommand extends BaseCommand {
  static readonly name = "exit";
  static readonly description = "Exit the CLI";
  static readonly usage = "exit";
  static readonly aliases = ["quit", "q"] as const;

  async execute(
    _args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    ctx.requestExit();
    return 0;
  }
}

export class HealthCommand extends BaseCommand {
  static readonly name = "health";
  static readonly description = "Check API gateway liveness";
  static readonly usage = "health";
  static readonly aliases = [] as const;

  async execute(
    _args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const { data } = await ctx.client.get<Record<string, unknown>>("/health", undefined, true);
    this.printTable(
      Object.entries(data).map(([key, value]) => ({ Field: key, Value: String(value) })),
    );
    return 0;
  }
}

export class ReadyCommand extends BaseCommand {
  static readonly name = "ready";
  static readonly description = "Check API gateway readiness";
  static readonly usage = "ready";
  static readonly aliases = [] as const;

  async execute(
    _args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const { data } = await ctx.client.get<Record<string, unknown>>("/ready", undefined, true);
    this.printTable(
      Object.entries(data).map(([key, value]) => ({ Field: key, Value: String(value) })),
    );
    return 0;
  }
}

export class ServicesCommand extends BaseCommand {
  static readonly name = "services";
  static readonly description = "List registered Moleculer services";
  static readonly usage = "services";
  static readonly aliases = ["svc"] as const;

  async execute(
    _args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const { data } = await ctx.client.get<{ services: Record<string, unknown>[]; nodeID: string }>(
      "/services",
      undefined,
      true,
    );
    this.info(`Gateway node: ${data.nodeID}`);
    this.printTable(data.services);
    return 0;
  }
}

export class MetricsCommand extends BaseCommand {
  static readonly name = "metrics";
  static readonly description = "Print Prometheus metrics";
  static readonly usage = "metrics [line-count]";
  static readonly aliases = ["prom"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const limit = Number(args[0] ?? "80");
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      this.error("line-count must be a positive integer");
      return 1;
    }
    const { data } = await ctx.client.get<string>("/metrics", undefined, true);
    const lines = String(data).split("\n").slice(0, limit);
    dd.heading(`Prometheus metrics (${lines.length} lines)`);
    console.log(lines.join("\n"));
    return 0;
  }
}
