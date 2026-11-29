import {
  loginRequestSchema,
  organizationCreateSchema,
  registerRequestSchema,
} from "@finflow/contracts";
import type { AuthResult, OrganizationView, UserView } from "../lib/api";
import { BaseCommand, type CommandContext } from "./BaseCommand";

abstract class UserAuthCommand extends BaseCommand {
  protected printUser(user: UserView): void {
    this.printTable([
      { Field: "id", Value: user.id },
      { Field: "email", Value: user.email },
      { Field: "fullName", Value: user.fullName ?? "-" },
      { Field: "status", Value: user.status },
      { Field: "createdAt", Value: user.createdAt },
    ]);
  }

  protected printToken(token: string): void {
    this.printTable([{ Field: "accessToken", Value: `${token.slice(0, 24)}...` }]);
  }
}

export class RegisterCommand extends UserAuthCommand {
  static readonly name = "register";
  static readonly description = "Register a FinFlow user";
  static readonly usage =
    'register {"email":"demo@finflow.local","password":"local-demo-password","fullName":"Demo"}';
  static readonly aliases = ["reg"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const parsed = registerRequestSchema.safeParse(data);
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }

    const { data: result } = await ctx.client.post<AuthResult>("/auth/register", parsed.data);
    ctx.client.setToken(result.accessToken);
    this.success(`Registered user ${result.user.id}`);
    this.printUser(result.user);
    this.printToken(result.accessToken);
    return 0;
  }
}

export class LoginCommand extends UserAuthCommand {
  static readonly name = "login";
  static readonly description = "Log in and receive a JWT";
  static readonly usage = 'login {"email":"demo@finflow.local","password":"local-demo-password"}';
  static readonly aliases = ["auth"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const parsed = loginRequestSchema.safeParse(data);
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }

    const { data: result } = await ctx.client.post<AuthResult>("/auth/login", parsed.data);
    ctx.client.setToken(result.accessToken);
    this.success(`Logged in as ${result.user.email}`);
    this.printUser(result.user);
    this.printToken(result.accessToken);
    return 0;
  }
}

export class UserCommand extends BaseCommand {
  static readonly name = "user";
  static readonly description = "Read a user by id";
  static readonly usage = "user <userId>";
  static readonly aliases = ["who"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const id = this.requireArg(args, 0, "userId");
    if (!id) return 1;
    const { data } = await ctx.client.get<UserView>(`/users/${encodeURIComponent(id)}`);
    this.printTable([
      { Field: "id", Value: data.id },
      { Field: "email", Value: data.email },
      { Field: "fullName", Value: data.fullName ?? "-" },
      { Field: "status", Value: data.status },
      { Field: "createdAt", Value: data.createdAt },
    ]);
    return 0;
  }
}

export class CreateOrganizationCommand extends BaseCommand {
  static readonly name = "org";
  static readonly description = "Create an organization";
  static readonly usage = 'org {"name":"Acme","slug":"acme","ownerId":"<userId>"}';
  static readonly aliases = ["new-org"] as const;

  async execute(
    _args: readonly string[],
    raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const data = this.parseJson(raw);
    if (!data) return 1;
    const parsed = organizationCreateSchema.safeParse({
      name: data.name,
      slug: typeof data.slug === "string" ? data.slug.toLowerCase() : data.slug,
    });
    if (!parsed.success) {
      this.reportValidation(parsed.error);
      return 1;
    }
    const ownerId = this.requireString(data.ownerId, "ownerId");
    if (!ownerId) return 1;

    const { data: organization } = await ctx.client.post<OrganizationView>("/organizations", {
      ...parsed.data,
      ownerId,
    });
    this.success(`Created organization ${organization.name} (${organization.id})`);
    this.printTable([
      { Field: "id", Value: organization.id },
      { Field: "name", Value: organization.name },
      { Field: "slug", Value: organization.slug },
      { Field: "ownerId", Value: organization.ownerId },
      { Field: "status", Value: organization.status },
    ]);
    return 0;
  }
}

export class OrganizationsCommand extends BaseCommand {
  static readonly name = "orgs";
  static readonly description = "List organizations";
  static readonly usage = "orgs [ownerId] [limit]";
  static readonly aliases = ["organizations"] as const;

  async execute(
    args: readonly string[],
    _raw: string,
    ctx: CommandContext,
  ): Promise<number | undefined> {
    const query = new URLSearchParams();
    if (args[0]) query.set("ownerId", args[0]);
    query.set("limit", args[1] ?? "20");
    const { data } = await ctx.client.get<{ items: OrganizationView[] }>(`/organizations?${query}`);
    this.printTable(data.items);
    return 0;
  }
}
