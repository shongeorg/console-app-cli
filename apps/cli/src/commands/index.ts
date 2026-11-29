import {
  CreateOrganizationCommand,
  LoginCommand,
  OrganizationsCommand,
  RegisterCommand,
  UserCommand,
} from "./accounts";
import type { CommandClass, CommandInfo } from "./BaseCommand";
import {
  ExitCommand,
  HealthCommand,
  HelpCommand,
  HistoryCommand,
  MetricsCommand,
  ReadyCommand,
  ServicesCommand,
} from "./core";
import {
  AnalyticsCommand,
  CreateLedgerAccountCommand,
  EntriesCommand,
  LedgerAccountsCommand,
  PaymentByIdCommand,
  PaymentCommand,
  PaymentsCommand,
  TransactionCommand,
  TransactionsCommand,
} from "./transfers";

const commands = [
  HelpCommand,
  HistoryCommand,
  ExitCommand,
  HealthCommand,
  ReadyCommand,
  ServicesCommand,
  MetricsCommand,
  RegisterCommand,
  LoginCommand,
  UserCommand,
  CreateOrganizationCommand,
  OrganizationsCommand,
  PaymentCommand,
  PaymentByIdCommand,
  PaymentsCommand,
  TransactionCommand,
  TransactionsCommand,
  CreateLedgerAccountCommand,
  LedgerAccountsCommand,
  EntriesCommand,
  AnalyticsCommand,
] as const;

const registry = new Map<string, CommandClass>();

for (const Command of commands) {
  if (registry.has(Command.name)) {
    throw new Error(`Duplicate command name: ${Command.name}`);
  }
  registry.set(Command.name, Command as CommandClass);
}

export function findCommandCollisions(): string[] {
  const owners = new Map<string, string>();
  const collisions: string[] = [];

  const claim = (token: string, source: string, owner: string): void => {
    const previous = owners.get(token);
    if (previous && previous !== owner) {
      collisions.push(`"${token}" (${source}) is claimed by ${previous} and ${owner}`);
      return;
    }
    owners.set(token, owner);
  };

  for (const name of registry.keys()) claim(name, "command name", name);
  for (const [name, Command] of registry) {
    for (const alias of Command.aliases) {
      claim(alias, `alias of ${name}`, name);
    }
  }
  return collisions;
}

const collisions = findCommandCollisions();
if (collisions.length > 0) {
  throw new Error(`Duplicate command names or aliases: ${collisions.join("; ")}`);
}

export function getCommand(name: string): CommandClass | null {
  const direct = registry.get(name.toLowerCase());
  if (direct) return direct;
  for (const Command of registry.values()) {
    if (Command.aliases.some((alias) => alias.toLowerCase() === name.toLowerCase())) {
      return Command;
    }
  }
  return null;
}

export function getCommandsInfo(): CommandInfo[] {
  return [...registry.entries()].map(([name, Command]) => ({
    name,
    description: Command.description,
    usage: Command.usage,
    aliases: Command.aliases,
  }));
}
