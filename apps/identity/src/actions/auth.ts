import { randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { env } from "@finflow/config";
import { loginRequestSchema, registerRequestSchema } from "@finflow/contracts";
import { db, users } from "@finflow/database";
import { AppError, notFound } from "@finflow/shared";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import type { Context } from "moleculer";

const secret = new TextEncoder().encode(env.JWT_SECRET);

function hashPassword(password: string): string {
  const salt = randomUUID();
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [algorithm, salt, expected] = stored.split(":");
  if (algorithm !== "scrypt" || !salt || !expected) return false;
  const actual = scryptSync(password, salt, 64);
  const expectedBuffer = Buffer.from(expected, "hex");
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer);
}

function publicUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
  };
}

async function signToken(user: typeof users.$inferSelect): Promise<string> {
  return new SignJWT({ email: user.email, name: user.fullName ?? undefined })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer("finflow")
    .setIssuedAt()
    .setExpirationTime(env.JWT_EXPIRES_IN)
    .sign(secret);
}

export const authActions = {
  async register(ctx: Context) {
    const input = registerRequestSchema.parse(ctx.params);
    const email = input.email.toLowerCase().trim();

    const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      throw new AppError("CONFLICT", "Email is already registered", 409);
    }

    const inserted = await db
      .insert(users)
      .values({
        email,
        passwordHash: hashPassword(input.password),
        fullName: input.fullName?.trim(),
      })
      .returning();

    const user = inserted[0];
    if (!user) throw new AppError("INTERNAL", "Unable to create user", 500);

    return { user: publicUser(user), accessToken: await signToken(user) };
  },

  async login(ctx: Context) {
    const input = loginRequestSchema.parse(ctx.params);
    const email = input.email.toLowerCase().trim();

    const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = found[0];
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new AppError("UNAUTHORIZED", "Invalid email or password", 401);
    }
    if (user.status !== "active") {
      throw new AppError("FORBIDDEN", "User is not active", 403);
    }

    return { user: publicUser(user), accessToken: await signToken(user) };
  },

  async get(ctx: Context<{ id: string }>) {
    const id = ctx.params.id;
    const found = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const user = found[0];
    if (!user) throw notFound("User");
    return publicUser(user);
  },
};
