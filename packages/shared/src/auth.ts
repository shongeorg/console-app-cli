import { env } from "@finflow/config";
import { db, organizationMembers, users } from "@finflow/database";
import { and, eq } from "drizzle-orm";
import { jwtVerify } from "jose";
import type { Context } from "moleculer";
import { AppError } from "./errors.js";

export const tenantRoles = [
  "viewer",
  "developer",
  "accountant",
  "finance_manager",
  "admin",
  "owner",
] as const;

export type TenantRole = (typeof tenantRoles)[number];

const roleRank: Record<TenantRole, number> = {
  viewer: 0,
  developer: 1,
  accountant: 2,
  finance_manager: 3,
  admin: 4,
  owner: 5,
};

export type AuthenticatedUser = {
  id: string;
  email: string;
};

export type Authorization = {
  user: AuthenticatedUser;
  memberships: Record<string, TenantRole[]>;
};

export type TenantContext = Authorization & {
  organizationId: string;
  roles: TenantRole[];
};

const secret = new TextEncoder().encode(env.JWT_SECRET);

function normalizedRoles(value: string): TenantRole[] {
  return tenantRoles.filter((role) => role === value);
}

function storeAuthorization(ctx: Context, authorization: Authorization): Authorization {
  (ctx.meta as Record<string, unknown>).authorization = authorization;
  return authorization;
}

export async function authenticate(ctx: Context): Promise<Authorization> {
  const meta = ctx.meta as Record<string, unknown>;
  const cached = meta.authorization;
  if (cached && typeof cached === "object") return cached as Authorization;

  const token = meta.accessToken;
  if (typeof token !== "string" || token.length === 0) {
    const apiKey = meta.apiKey;
    if (typeof apiKey !== "string" || apiKey.length === 0) {
      throw new AppError("UNAUTHORIZED", "Authentication required", 401);
    }
    const resolved = await ctx.call<
      { keyId: string; organizationId: string; scopes: string[] },
      { key: string; ip?: string }
    >(
      "api-keys.resolve",
      typeof meta.ipAddress === "string" ? { key: apiKey, ip: meta.ipAddress } : { key: apiKey },
      { meta: { internal: true } },
    );
    const roles: TenantRole[] = resolved.scopes.includes("admin") ? ["admin"] : ["developer"];
    return storeAuthorization(ctx, {
      user: { id: resolved.keyId, email: `api-key:${resolved.keyId}` },
      memberships: { [resolved.organizationId]: roles },
    });
  }

  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: "finflow",
    });
    if (!payload.sub) throw new AppError("UNAUTHORIZED", "Invalid access token", 401);

    const found = await db
      .select({ id: users.id, email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);
    const user = found[0];
    if (user?.status !== "active") {
      throw new AppError("UNAUTHORIZED", "Invalid access token", 401);
    }

    const membershipRows = await db
      .select({
        organizationId: organizationMembers.organizationId,
        role: organizationMembers.role,
      })
      .from(organizationMembers)
      .where(eq(organizationMembers.userId, user.id));

    const memberships: Record<string, TenantRole[]> = {};
    for (const row of membershipRows) {
      const role = normalizedRoles(row.role)[0];
      if (!role) continue;
      memberships[row.organizationId] = [...(memberships[row.organizationId] ?? []), role];
    }

    return storeAuthorization(ctx, {
      user: { id: user.id, email: user.email },
      memberships,
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("UNAUTHORIZED", "Invalid or expired access token", 401);
  }
}

export function hasRole(roles: readonly TenantRole[], required: TenantRole): boolean {
  return roles.some((role) => roleRank[role] >= roleRank[required]);
}

export async function requireTenant(
  ctx: Context,
  organizationId: unknown,
  required: TenantRole = "viewer",
): Promise<TenantContext> {
  const auth = await authenticate(ctx);
  if (typeof organizationId !== "string" || organizationId.length === 0) {
    throw new AppError("VALIDATION_ERROR", "organizationId is required", 400);
  }

  const roles = auth.memberships[organizationId] ?? [];
  if (roles.length === 0) {
    throw new AppError("FORBIDDEN", "No access to this organization", 403);
  }
  if (!hasRole(roles, required)) {
    throw new AppError("FORBIDDEN", `Requires ${required} role or higher`, 403);
  }

  return { ...auth, organizationId, roles };
}

export async function authorizedOrganizationIds(
  ctx: Context,
  required: TenantRole = "viewer",
): Promise<string[]> {
  const auth = await authenticate(ctx);
  return Object.entries(auth.memberships)
    .filter(([, roles]) => hasRole(roles, required))
    .map(([organizationId]) => organizationId);
}

export function assertInternalCall(ctx: Context): void {
  if ((ctx.meta as Record<string, unknown>).internal !== true) {
    throw new AppError("FORBIDDEN", "Internal action", 403);
  }
}

export async function userExists(userId: string): Promise<boolean> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  return rows.length > 0;
}

export async function organizationMemberExists(
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.userId, userId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
