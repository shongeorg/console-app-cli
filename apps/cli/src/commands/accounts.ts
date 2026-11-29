import { createAccountRequestSchema } from "@lab/contracts";
import type { AccountView, WalletView } from "../lib/api";
import { BaseCommand, type CommandContext } from "./BaseCommand";

export class CreateAccountCommand extends BaseCommand {
  static readonly name = "create-account";
  static readonly description = "Create a synthetic account and wallet";
  static readonly usage =
    'create-account {"customerId":"cli-1","currency":"USD","initialBalanceMinor":"100000"}';
  static readonly aliases = ["new-account", "ca"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const parsed = createAccountRequestSchema.safeParse(data);
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }

    const correlationId = this.correlationId(data.correlationId);
    const { body } = await ctx.client.post<{ account: AccountView; wallet: WalletView }>(
      "/accounts",
      parsed.data,
      { "x-correlation-id": correlationId },
    );

    this.success(`Created account ${body.account.id} with wallet ${body.wallet.id}`);
    this.printTable([
      { Field: "accountId", Value: body.account.id },
      { Field: "walletId", Value: body.wallet.id },
      { Field: "customerId", Value: body.account.customerId },
      { Field: "currency", Value: body.wallet.currency },
      { Field: "balanceMinor", Value: body.wallet.balanceMinor },
      { Field: "correlationId", Value: correlationId },
    ]);
  }
}

export class AccountCommand extends BaseCommand {
  static readonly name = "account";
  static readonly description = "Read an account by id";
  static readonly usage = "account <accountId>";
  static readonly aliases = ["acct"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "accountId");
    if (!id) return 1;
    const { body } = await ctx.client.get<AccountView>(`/accounts/${encodeURIComponent(id)}`);
    this.printTable([
      { Field: "id", Value: body.id },
      { Field: "customerId", Value: body.customerId },
      { Field: "currency", Value: body.currency },
      { Field: "status", Value: body.status },
      { Field: "createdAt", Value: body.createdAt },
    ]);
  }
}

export class WalletCommand extends BaseCommand {
  static readonly name = "wallet";
  static readonly description = "Read a wallet by id (Redis cache-aside)";
  static readonly usage = "wallet <walletId>";
  static readonly aliases = ["wal"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "walletId");
    if (!id) return 1;
    const { body } = await ctx.client.get<WalletView>(`/wallets/${encodeURIComponent(id)}`);
    this.printTable([
      { Field: "id", Value: body.id },
      { Field: "accountId", Value: body.accountId },
      { Field: "currency", Value: body.currency },
      { Field: "balanceMinor", Value: body.balanceMinor },
      { Field: "version", Value: String(body.version) },
    ]);
  }
}
