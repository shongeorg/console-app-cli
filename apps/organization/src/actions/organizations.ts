import { organizationCreateSchema } from "@finflow/contracts";
import { db, organizationMembers, organizations, users } from "@finflow/database";
import { AppError, notFound } from "@finflow/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Context } from "moleculer";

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

export const organizationActions = {
  async create(ctx: Context) {
    const input = organizationCreateSchema.parse({
      ...(ctx.params as Record<string, unknown>),
      slug: String((ctx.params as Record<string, unknown>).slug ?? "")
        .toLowerCase()
        .trim(),
    });
    const ownerId = (ctx.params as Record<string, unknown>).ownerId;
    if (typeof ownerId !== "string") {
      throw new AppError("VALIDATION_ERROR", "ownerId is required", 400);
    }

    const owner = await db.select().from(users).where(eq(users.id, ownerId)).limit(1);
    if (owner.length === 0) throw new AppError("VALIDATION_ERROR", "Unknown ownerId", 400);

    const existing = await db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, input.slug))
      .limit(1);
    if (existing.length > 0)
      throw new AppError("CONFLICT", "Organization slug already exists", 409);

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

    return view(created);
  },

  async list(ctx: Context<{ ownerId?: string; limit?: number; offset?: number }>) {
    const limit = Math.min(Math.max(ctx.params.limit ?? 20, 1), 100);
    const offset = Math.max(ctx.params.offset ?? 0, 0);
    const where = ctx.params.ownerId ? eq(organizations.ownerId, ctx.params.ownerId) : undefined;

    const rows = await db
      .select()
      .from(organizations)
      .where(where)
      .orderBy(desc(organizations.createdAt))
      .limit(limit)
      .offset(offset);

    return { items: rows.map(view), limit, offset };
  },

  async get(ctx: Context<{ id: string }>) {
    const found = await db
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, ctx.params.id), eq(organizations.status, "active")))
      .limit(1);
    const organization = found[0];
    if (!organization) throw notFound("Organization");
    return view(organization);
  },
};
