import { createTransferRequestSchema, loadSetupSchema } from "@lab/contracts";
import type { EntryView, PostingView, TransferView } from "../lib/api";
import { BaseCommand, type CommandContext } from "./BaseCommand";

export class TransferCommand extends BaseCommand {
  static readonly name = "transfer";
  static readonly description = "Submit an idempotent money transfer";
  static readonly usage =
    'transfer {"sourceWalletId":"...","destinationWalletId":"...","amountMinor":"100","currency":"USD"}';
  static readonly aliases = ["pay", "send"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const parsed = createTransferRequestSchema.safeParse({
      sourceWalletId: data.sourceWalletId,
      destinationWalletId: data.destinationWalletId,
      amountMinor: data.amountMinor,
      currency: data.currency,
      correlationId: data.correlationId,
    });
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }

    const idempotencyKey = this.idempotencyKey(data.idempotencyKey);
    const correlationId = this.correlationId(data.correlationId);
    const { status, body } = await ctx.client.post<TransferView>(
      "/transfers",
      { ...parsed.data, correlationId },
      { "idempotency-key": idempotencyKey, "x-correlation-id": correlationId },
    );

    this.success(
      `${status === 201 ? "Submitted" : "Accepted"} transfer ${body.id} (${body.state})`,
    );
    this.printTable([
      { Field: "id", Value: body.id },
      { Field: "state", Value: body.state },
      { Field: "amountMinor", Value: body.amountMinor },
      { Field: "currency", Value: body.currency },
      { Field: "source", Value: body.sourceWalletId },
      { Field: "destination", Value: body.destinationWalletId },
      { Field: "idempotencyKey", Value: body.idempotencyKey },
      { Field: "correlationId", Value: body.correlationId },
      { Field: "failureReason", Value: body.failureReason ?? "-" },
    ]);
  }
}

export class TransferByIdCommand extends BaseCommand {
  static readonly name = "show-transfer";
  static readonly description = "Read a transfer by id";
  static readonly usage = "show-transfer <transferId>";
  static readonly aliases = ["tx"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "transferId");
    if (!id) return 1;
    const { body } = await ctx.client.get<TransferView>(`/transfers/${encodeURIComponent(id)}`);
    this.printTable([
      { Field: "id", Value: body.id },
      { Field: "state", Value: body.state },
      { Field: "amountMinor", Value: body.amountMinor },
      { Field: "currency", Value: body.currency },
      { Field: "source", Value: body.sourceWalletId },
      { Field: "destination", Value: body.destinationWalletId },
      { Field: "idempotencyKey", Value: body.idempotencyKey },
      { Field: "correlationId", Value: body.correlationId },
      { Field: "postedAt", Value: "postedAt" in body ? String(body.postedAt) : "-" },
      { Field: "failureReason", Value: body.failureReason ?? "-" },
    ]);
  }
}

export class TransfersCommand extends BaseCommand {
  static readonly name = "transfers";
  static readonly description = "List recent transfers";
  static readonly usage = "transfers [posted|failed] [limit]";
  static readonly aliases = ["txs", "list-transfers"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const status = args[0];
    const limitRaw = args[1] ?? "20";
    const limit = Number(limitRaw);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      this.error("limit must be an integer between 1 and 100");
      return 1;
    }
    if (status && status !== "posted" && status !== "failed") {
      this.error("status must be posted or failed");
      return 1;
    }
    const query = new URLSearchParams({ limit: String(limit) });
    if (status) query.set("status", status);
    const { body } = await ctx.client.get<{ items: TransferView[] }>(`/transfers?${query}`);
    this.printTable(
      body.items.map((item) => ({
        id: item.id,
        state: item.state,
        amountMinor: item.amountMinor,
        currency: item.currency,
        source: item.sourceWalletId,
        destination: item.destinationWalletId,
        createdAt: "createdAt" in item ? String(item.createdAt) : "-",
      })),
    );
  }
}

export class PostingCommand extends BaseCommand {
  static readonly name = "posting";
  static readonly description = "Show the double-entry posting for a transfer";
  static readonly usage = "posting <transferId>";
  static readonly aliases = ["ledger"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "transferId");
    if (!id) return 1;
    const { body } = await ctx.client.get<PostingView>(
      `/ledger/transfers/${encodeURIComponent(id)}`,
    );
    this.printTable([
      { Field: "transferId", Value: body.transferId },
      { Field: "amountMinor", Value: body.amountMinor },
      { Field: "currency", Value: body.currency },
      { Field: "debitEntryId", Value: body.debitEntryId },
      { Field: "creditEntryId", Value: body.creditEntryId },
    ]);
    if (body.entries.length === 0) {
      this.warn("No ledger entries found");
      return;
    }
    this.printTable(
      body.entries.map((entry: EntryView) => ({
        id: entry.id,
        side: entry.side,
        walletId: entry.walletId,
        amountMinor: entry.amountMinor,
        currency: entry.currency,
      })),
    );
  }
}

export class EntriesCommand extends BaseCommand {
  static readonly name = "entries";
  static readonly description = "List ledger entries for a wallet";
  static readonly usage = "entries <walletId> [limit]";
  static readonly aliases = ["ledger-entries"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "walletId");
    if (!id) return 1;
    const limit = Number(args[1] ?? "20");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
      this.error("limit must be an integer between 1 and 200");
      return 1;
    }
    const { body } = await ctx.client.get<{ items: EntryView[] }>(
      `/ledger/wallets/${encodeURIComponent(id)}/entries?limit=${limit}`,
    );
    this.printTable(
      body.items.map((entry) => ({
        id: entry.id,
        transferId: entry.transferId,
        side: entry.side,
        amountMinor: entry.amountMinor,
        currency: entry.currency,
      })),
    );
  }
}

export class AnalyticsCommand extends BaseCommand {
  static readonly name = "analytics";
  static readonly description = "Read the DynamoDB wallet projection";
  static readonly usage = "analytics <walletId> [limit] [day]";
  static readonly aliases = ["projection"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "walletId");
    if (!id) return 1;
    const query = new URLSearchParams({ limit: args[1] ?? "20" });
    if (args[2]) query.set("day", args[2]);
    const { body } = await ctx.client.get<{ items: Record<string, unknown>[] }>(
      `/analytics/wallets/${encodeURIComponent(id)}?${query}`,
    );
    this.printTable(
      body.items.map((item) =>
        Object.fromEntries(
          Object.entries(item).map(([key, value]) => [key, value === null ? "-" : String(value)]),
        ),
      ),
    );
  }
}

export class SetupCommand extends BaseCommand {
  static readonly name = "setup";
  static readonly description = "Create deterministic synthetic wallets for experiments";
  static readonly usage = 'setup {"wallets":4,"seed":12345,"openingBalanceMinor":"1000000000000"}';
  static readonly aliases = ["fixture"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const parsed = loadSetupSchema.safeParse(data);
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }
    const { body } = await ctx.client.post<{ walletIds: string[] }>("/load/setup", parsed.data);
    this.success(`Created ${body.walletIds.length} synthetic wallets`);
    this.printTable(body.walletIds.map((walletId, index) => ({ "#": index + 1, walletId })));
  }
}
