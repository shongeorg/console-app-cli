import { organizationCreateSchema } from "@finflow/contracts";
import {
  db,
  organizationInvitations,
  organizationMembers,
  organizations,
  users,
} from "@finflow/database";
import {
  AppError,
  assertInternalCall,
  authenticate,
  generateOpaqueToken,
  hashSecret,
  notFound,
  recordAudit,
  requireTenant,
  userExists,
} from "@finflow/shared";
import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { Context } from "moleculer";
import { z } from "zod";

const inviteSchema = z.object({
  organizationId: z.string().min(1),
  email: z.string().email(),
  role: z.enum(["viewer", "developer", "accountant", "finance_manager", "admin"]).default("viewer"),
});
const invitationTokenSchema = z.object({ token: z.string().min(10) });
const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(160).optional(),
  status: z.enum(["active", "suspended"]).optional(),
});
const memberRoleSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1),
  role: z.enum(["viewer", "developer", "accountant", "finance_manager", "admin", "owner"]),
});

function view(organization: typeof organizations.$inferSelect) {
  return {
    id: organization.id,
    ownerId: organization.ownerId,
    name: organization.name,
    slug: organization.slug,
    status: organization.status,
    createdAt: organization.createdAt.toISOString(),
  };
}

function invitationView(row: typeof organizationInvitations.$inferSelect) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    email: row.email,
    role: row.role,
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export const organizationActions = {
  async create(ctx: Context) {
    const auth = await authenticate(ctx);
    const input = organizationCreateSchema.parse({
      ...(ctx.params as Record<string, unknown>),
      slug: String((ctx.params as Record<string, unknown>).slug ?? "")
        .toLowerCase()
        .trim(),
    });
    const ownerId = (ctx.params as Record<string, unknown>).ownerId;
    if (typeof ownerId !== "string" || ownerId !== auth.user.id) {
      throw new AppError("FORBIDDEN", "An organization can only be created for yourself", 403);
    }
    if (!(await userExists(ownerId))) {
      throw new AppError("VALIDATION_ERROR", "Unknown ownerId", 400);
    }

    const existing = await db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, input.slug))
      .limit(1);
    if (existing.length > 0) {
      throw new AppError("CONFLICT", "Organization slug already exists", 409);
    }

    const created = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(organizations)
        .values({ ownerId, name: input.name, slug: input.slug })
        .returning();
      const organization = inserted[0];
      if (!organization) throw new AppError("INTERNAL", "Unable to create organization", 500);
      await tx.insert(organizationMembers).values({
        organizationId: organization.id,
        userId: ownerId,
        role: "owner",
      });
      return organization;
    });

    await recordAudit(ctx, {
      action: "organization.created",
      targetType: "organization",
      targetId: created.id,
      organizationId: created.id,
      metadata: { slug: created.slug },
    });
    return view(created);
  },

  async list(ctx: Context<{ ownerId?: string; limit?: number; offset?: number }>) {
    const auth = await authenticate(ctx);
    const limit = Math.min(Math.max(ctx.params.limit ?? 20, 1), 100);
    const offset = Math.max(ctx.params.offset ?? 0, 0);
    const organizationIds = Object.keys(auth.memberships);
    if (ctx.params.ownerId && ctx.params.ownerId !== auth.user.id) {
      throw new AppError("FORBIDDEN", "No access to another owner's organizations", 403);
    }
    if (organizationIds.length === 0) return { items: [], limit, offset, total: 0 };

    const rows = await db
      .select()
      .from(organizations)
      .where(inArray(organizations.id, organizationIds))
      .orderBy(desc(organizations.createdAt))
      .limit(limit)
      .offset(offset);
    return { items: rows.map(view), limit, offset, total: rows.length };
  },

  async get(ctx: Context<{ id: string }>) {
    await requireTenant(ctx, ctx.params.id);
    const found = await db
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, ctx.params.id), eq(organizations.status, "active")))
      .limit(1);
    const organization = found[0];
    if (!organization) throw notFound("Organization");
    return view(organization);
  },

  async update(ctx: Context) {
    const input = updateSchema.parse(ctx.params);
    await requireTenant(ctx, input.id, "admin");
    const updated = await db
      .update(organizations)
      .set({
        ...(input.name ? { name: input.name } : {}),
        ...(input.status ? { status: input.status } : {}),
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, input.id))
      .returning();
    const organization = updated[0];
    if (!organization) throw notFound("Organization");
    await recordAudit(ctx, {
      action: "organization.updated",
      targetType: "organization",
      targetId: organization.id,
      organizationId: organization.id,
      metadata: { name: organization.name, status: organization.status },
    });
    return view(organization);
  },

  async invite(ctx: Context) {
    const input = inviteSchema.parse(ctx.params);
    const tenant = await requireTenant(ctx, input.organizationId, "admin");
    const email = input.email.toLowerCase().trim();
    const token = generateOpaqueToken("ffin");
    await db.insert(organizationInvitations).values({
      organizationId: tenant.organizationId,
      email,
      role: input.role,
      tokenHash: hashSecret(token),
      invitedBy: tenant.user.id,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    await recordAudit(ctx, {
      action: "organization.invitation.created",
      targetType: "invitation",
      targetId: email,
      organizationId: tenant.organizationId,
      metadata: { role: input.role },
    });
    return {
      ...invitationView(
        (
          await db
            .select()
            .from(organizationInvitations)
            .where(eq(organizationInvitations.tokenHash, hashSecret(token)))
            .limit(1)
        )[0] as typeof organizationInvitations.$inferSelect,
      ),
      invitationToken: token,
    };
  },

  async listInvitations(ctx: Context<{ organizationId: string }>) {
    const tenant = await requireTenant(ctx, ctx.params.organizationId, "admin");
    const rows = await db
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.organizationId, tenant.organizationId))
      .orderBy(desc(organizationInvitations.createdAt));
    return { items: rows.map(invitationView) };
  },

  async acceptInvitation(ctx: Context) {
    const auth = await authenticate(ctx);
    const input = invitationTokenSchema.parse(ctx.params);
    const tokenHash = hashSecret(input.token);
    const found = await db
      .select()
      .from(organizationInvitations)
      .where(
        and(
          eq(organizationInvitations.tokenHash, tokenHash),
          isNull(organizationInvitations.acceptedAt),
          isNull(organizationInvitations.revokedAt),
          gt(organizationInvitations.expiresAt, new Date()),
        ),
      )
      .limit(1);
    const invitation = found[0];
    if (!invitation) throw new AppError("NOT_FOUND", "Invitation not found or expired", 404);
    if (invitation.email !== auth.user.email) {
      throw new AppError("FORBIDDEN", "Invitation is addressed to another user", 403);
    }

    await db.transaction(async (tx) => {
      await tx
        .insert(organizationMembers)
        .values({
          organizationId: invitation.organizationId,
          userId: auth.user.id,
          role: invitation.role,
        })
        .onConflictDoUpdate({
          target: [organizationMembers.organizationId, organizationMembers.userId],
          set: { role: invitation.role, updatedAt: new Date() },
        });
      await tx
        .update(organizationInvitations)
        .set({ acceptedAt: new Date() })
        .where(eq(organizationInvitations.id, invitation.id));
    });
    await recordAudit(ctx, {
      action: "organization.member.joined",
      targetType: "organization",
      targetId: invitation.organizationId,
      organizationId: invitation.organizationId,
      metadata: { role: invitation.role },
    });
    return { organizationId: invitation.organizationId, role: invitation.role };
  },

  async revokeInvitation(ctx: Context<{ id: string }>) {
    const found = await db
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.id, ctx.params.id))
      .limit(1);
    const invitation = found[0];
    if (!invitation) throw notFound("Invitation");
    await requireTenant(ctx, invitation.organizationId, "admin");
    await db
      .update(organizationInvitations)
      .set({ revokedAt: new Date() })
      .where(eq(organizationInvitations.id, invitation.id));
    return { revoked: true };
  },

  async listMembers(ctx: Context<{ organizationId: string }>) {
    const tenant = await requireTenant(ctx, ctx.params.organizationId);
    const rows = await db
      .select({
        userId: organizationMembers.userId,
        role: organizationMembers.role,
        email: users.email,
        fullName: users.fullName,
        createdAt: organizationMembers.createdAt,
      })
      .from(organizationMembers)
      .innerJoin(users, eq(organizationMembers.userId, users.id))
      .where(eq(organizationMembers.organizationId, tenant.organizationId))
      .orderBy(desc(organizationMembers.createdAt));
    return {
      items: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  },

  async updateMemberRole(ctx: Context) {
    const input = memberRoleSchema.parse(ctx.params);
    await requireTenant(ctx, input.organizationId, "admin");
    if (input.role === "owner") {
      throw new AppError("FORBIDDEN", "Owner role cannot be assigned", 403);
    }
    const updated = await db
      .update(organizationMembers)
      .set({ role: input.role, updatedAt: new Date() })
      .where(
        and(
          eq(organizationMembers.organizationId, input.organizationId),
          eq(organizationMembers.userId, input.userId),
        ),
      )
      .returning();
    const member = updated[0];
    if (!member) throw notFound("Member");
    await recordAudit(ctx, {
      action: "organization.member.role_changed",
      targetType: "member",
      targetId: input.userId,
      organizationId: input.organizationId,
      metadata: { role: input.role },
    });
    return member;
  },

  async removeMember(ctx: Context<{ organizationId: string; userId: string }>) {
    const tenant = await requireTenant(ctx, ctx.params.organizationId, "admin");
    const organization = await db
      .select({ ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, tenant.organizationId))
      .limit(1);
    if (organization[0]?.ownerId === ctx.params.userId) {
      throw new AppError("FORBIDDEN", "The owner cannot be removed", 403);
    }
    await db
      .delete(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, tenant.organizationId),
          eq(organizationMembers.userId, ctx.params.userId),
        ),
      );
    await recordAudit(ctx, {
      action: "organization.member.removed",
      targetType: "member",
      targetId: ctx.params.userId,
      organizationId: tenant.organizationId,
    });
    return { removed: true };
  },

  async exists(ctx: Context<{ id: string }>) {
    assertInternalCall(ctx);
    const found = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, ctx.params.id))
      .limit(1);
    return found.length > 0;
  },

  async memberOrganizations(ctx: Context<{ userId: string }>) {
    assertInternalCall(ctx);
    const rows = await db
      .select({ organizationId: organizationMembers.organizationId })
      .from(organizationMembers)
      .where(eq(organizationMembers.userId, ctx.params.userId));
    return { organizationIds: rows.map((row) => row.organizationId) };
  },
};
