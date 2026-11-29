import { ledgerAccountCreateSchema, paymentCreateSchema } from "@finflow/contracts";
import type { LedgerAccountView, LedgerEntryView, PaymentView, TransactionView } from "../lib/api";
import { BaseCommand, type CommandContext } from "./BaseCommand";

function limitFrom(value: string | undefined, fallback: number, max: number): number | null {
  const parsed = Number(value ?? String(fallback));
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : null;
}

export class PaymentCommand extends BaseCommand {
  static readonly name = "payment";
  static readonly description = "Create an idempotent payment";
  static readonly usage =
    'payment {"organizationId":"...","sourceAccountId":"...","destinationAccountId":"...","amountMinor":"1000","currency":"USD"}';
  static readonly aliases = ["pay", "send"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const organizationId = this.requireString(data.organizationId, "organizationId");
    if (!organizationId) return 1;

    const parsed = paymentCreateSchema.safeParse(data);
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }

    const idempotencyKey = this.idempotencyKey(data.idempotencyKey);
    const correlationId = this.correlationId(data.correlationId);
    const { data: payment } = await ctx.client.post<PaymentView>(
      "/payments",
      { ...parsed.data, organizationId, idempotencyKey },
      { "idempotency-key": idempotencyKey, "x-correlation-id": correlationId },
    );

    this.success(
      `${payment.replayed ? "Replayed" : "Created"} payment ${payment.id} (${payment.status})`,
    );
    this.printTable([
      { Field: "id", Value: payment.id },
      { Field: "status", Value: payment.status },
      { Field: "amountMinor", Value: payment.amountMinor },
      { Field: "currency", Value: payment.currency },
      { Field: "sourceAccountId", Value: payment.sourceAccountId },
      { Field: "destinationAccountId", Value: payment.destinationAccountId },
      { Field: "idempotencyKey", Value: payment.idempotencyKey },
      { Field: "correlationId", Value: payment.correlationId },
    ]);
  }
}

export class PaymentByIdCommand extends BaseCommand {
  static readonly name = "show-payment";
  static readonly description = "Read a payment by id";
  static readonly usage = "show-payment <paymentId>";
  static readonly aliases = ["pmt"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "paymentId");
    if (!id) return 1;
    const { data } = await ctx.client.get<PaymentView>(`/payments/${encodeURIComponent(id)}`);
    this.printTable([
      { Field: "id", Value: data.id },
      { Field: "status", Value: data.status },
      { Field: "amountMinor", Value: data.amountMinor },
      { Field: "currency", Value: data.currency },
      { Field: "organizationId", Value: data.organizationId },
      { Field: "createdAt", Value: data.createdAt },
    ]);
  }
}

export class PaymentsCommand extends BaseCommand {
  static readonly name = "payments";
  static readonly description = "List payments for an organization";
  static readonly usage = "payments <organizationId> [limit]";
  static readonly aliases = ["pays"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const organizationId = this.requireArg(args, 0, "organizationId");
    if (!organizationId) return 1;
    const limit = limitFrom(args[1], 20, 100);
    if (limit === null) {
      this.error("limit must be an integer between 1 and 100");
      return 1;
    }
    const query = new URLSearchParams({ organizationId, limit: String(limit) });
    const { data } = await ctx.client.get<{ items: PaymentView[] }>(`/payments?${query}`);
    this.printTable(data.items);
  }
}

export class TransactionCommand extends BaseCommand {
  static readonly name = "transaction";
  static readonly description = "Read a transaction by id";
  static readonly usage = "transaction <transactionId>";
  static readonly aliases = ["tx"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "transactionId");
    if (!id) return 1;
    const { data } = await ctx.client.get<TransactionView>(
      `/transactions/${encodeURIComponent(id)}`,
    );
    this.printTable([
      { Field: "id", Value: data.id },
      { Field: "status", Value: data.status },
      { Field: "paymentId", Value: data.paymentId ?? "-" },
      { Field: "amountMinor", Value: data.amountMinor },
      { Field: "currency", Value: data.currency },
      { Field: "correlationId", Value: data.correlationId },
      { Field: "createdAt", Value: data.createdAt },
    ]);
  }
}

export class TransactionsCommand extends BaseCommand {
  static readonly name = "transactions";
  static readonly description = "List transactions for an organization";
  static readonly usage = "transactions <organizationId> [limit]";
  static readonly aliases = ["txs"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const organizationId = this.requireArg(args, 0, "organizationId");
    if (!organizationId) return 1;
    const limit = limitFrom(args[1], 20, 100);
    if (limit === null) {
      this.error("limit must be an integer between 1 and 100");
      return 1;
    }
    const query = new URLSearchParams({ organizationId, limit: String(limit) });
    const { data } = await ctx.client.get<{ items: TransactionView[] }>(`/transactions?${query}`);
    this.printTable(data.items);
  }
}

export class CreateLedgerAccountCommand extends BaseCommand {
  static readonly name = "ledger-account";
  static readonly description = "Create a ledger account";
  static readonly usage =
    'ledger-account {"organizationId":"...","ownerId":"...","name":"Wallet","currency":"USD","type":"asset"}';
  static readonly aliases = ["account"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const organizationId = this.requireString(data.organizationId, "organizationId");
    if (!organizationId) return 1;
    const parsed = ledgerAccountCreateSchema.safeParse(data);
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }

    const { data: account } = await ctx.client.post<LedgerAccountView>("/ledger/accounts", {
      ...parsed.data,
      organizationId,
    });
    this.success(`Created ledger account ${account.name} (${account.id})`);
    this.printTable([
      { Field: "id", Value: account.id },
      { Field: "name", Value: account.name },
      { Field: "type", Value: account.type },
      { Field: "currency", Value: account.currency },
      { Field: "organizationId", Value: account.organizationId },
    ]);
  }
}

export class LedgerAccountsCommand extends BaseCommand {
  static readonly name = "ledger-accounts";
  static readonly description = "List ledger accounts for an organization";
  static readonly usage = "ledger-accounts <organizationId> [limit]";
  static readonly aliases = ["accounts"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const organizationId = this.requireArg(args, 0, "organizationId");
    if (!organizationId) return 1;
    const limit = limitFrom(args[1], 20, 100);
    if (limit === null) {
      this.error("limit must be an integer between 1 and 100");
      return 1;
    }
    const query = new URLSearchParams({ organizationId, limit: String(limit) });
    const { data } = await ctx.client.get<{ items: LedgerAccountView[] }>(
      `/ledger/accounts?${query}`,
    );
    this.printTable(data.items);
  }
}

export class EntriesCommand extends BaseCommand {
  static readonly name = "entries";
  static readonly description = "List ledger entries for an account";
  static readonly usage = "entries <accountId> [limit]";
  static readonly aliases = ["ledger"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const accountId = this.requireArg(args, 0, "accountId");
    if (!accountId) return 1;
    const limit = limitFrom(args[1], 20, 200);
    if (limit === null) {
      this.error("limit must be an integer between 1 and 200");
      return 1;
    }
    const query = new URLSearchParams({ accountId, limit: String(limit) });
    const { data } = await ctx.client.get<{ items: LedgerEntryView[] }>(`/ledger/entries?${query}`);
    this.printTable(data.items);
  }
}

export class AnalyticsCommand extends BaseCommand {
  static readonly name = "analytics";
  static readonly description = "Read FinFlow analytics overview";
  static readonly usage = "analytics";
  static readonly aliases = ["stats"] as const;

  async execute(
    _args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const { data } = await ctx.client.get<Record<string, unknown>>("/analytics/overview");
    this.printTable(
      Object.entries(data).map(([key, value]) => ({ Field: key, Value: String(value) })),
    );
    return 0;
  }
}
