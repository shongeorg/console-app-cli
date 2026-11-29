import { randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { env } from "@finflow/config";
import {
  confirmPasswordResetSchema,
  loginRequestSchema,
  mfaVerifySchema,
  passwordResetRequestSchema,
  refreshRequestSchema,
  registerRequestSchema,
  verifyEmailRequestSchema,
} from "@finflow/contracts";
import { authTokens, db, organizationMembers, refreshTokens, users } from "@finflow/database";
import {
  AppError,
  assertInternalCall,
  authenticate,
  generateOpaqueToken,
  generateTotpSecret,
  hashSecret,
  notFound,
  recordAudit,
  totp,
  userExists,
} from "@finflow/shared";
import { and, eq, gt, isNull } from "drizzle-orm";
import { SignJWT } from "jose";
import type { Context } from "moleculer";

const secret = new TextEncoder().encode(env.JWT_SECRET);
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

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
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    mfaEnabled: Boolean(user.mfaEnabledAt),
    createdAt: user.createdAt.toISOString(),
  };
}

function durationMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const amount = Number(match[1]);
  const unit = match[2];
  const factor =
    unit === "s" ? 1000 : unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
  return amount * factor;
}

async function signToken(user: typeof users.$inferSelect): Promise<string> {
  return new SignJWT({ email: user.email, name: user.fullName ?? undefined })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer("finflow")
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(env.JWT_EXPIRES_IN)
    .sign(secret);
}

type IssuedSession = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

async function issueSession(
  ctx: Context,
  user: typeof users.$inferSelect,
  userAgent?: string,
  ipAddress?: string,
): Promise<IssuedSession> {
  const refreshToken = generateOpaqueToken("ffrt");
  const expiresAt = new Date(Date.now() + durationMs(env.REFRESH_TOKEN_EXPIRES_IN));
  await db.insert(refreshTokens).values({
    userId: user.id,
    tokenHash: hashSecret(refreshToken),
    expiresAt,
    userAgent: userAgent ?? null,
    ipAddress: ipAddress ?? null,
  });
  await recordAudit(ctx, {
    action: "auth.session.issued",
    targetType: "user",
    targetId: user.id,
    metadata: { email: user.email },
  });
  return {
    accessToken: await signToken(user),
    refreshToken,
    expiresIn: Math.floor(durationMs(env.JWT_EXPIRES_IN) / 1000),
  };
}

function requestMeta(ctx: Context): Record<string, unknown> {
  return ctx.meta as Record<string, unknown>;
}

function verifyMfaCode(secret: string, code: string): boolean {
  const step = Math.floor(Date.now() / 30_000);
  return [-1, 0, 1].some((offset) => totp(secret, step + offset) === code);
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
        fullName: input.fullName?.trim() ?? null,
      })
      .returning();
    const user = inserted[0];
    if (!user) throw new AppError("INTERNAL", "Unable to create user", 500);

    const verificationToken = generateOpaqueToken("ffev");
    await db.insert(authTokens).values({
      userId: user.id,
      tokenHash: hashSecret(verificationToken),
      type: "email_verification",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    await recordAudit(ctx, {
      action: "auth.register",
      targetType: "user",
      targetId: user.id,
      metadata: { email },
    });

    const session = await issueSession(ctx, user);
    return {
      user: publicUser(user),
      ...session,
      emailVerificationToken: env.NODE_ENV === "production" ? undefined : verificationToken,
    };
  },

  async login(ctx: Context) {
    const input = loginRequestSchema.parse(ctx.params);
    const params = ctx.params as Record<string, unknown>;
    const email = input.email.toLowerCase().trim();

    const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = found[0];
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      if (user) {
        const attempts = user.failedLoginAttempts + 1;
        await db
          .update(users)
          .set({
            failedLoginAttempts: attempts,
            lockedUntil:
              attempts >= MAX_FAILED_LOGINS
                ? new Date(Date.now() + LOCK_MINUTES * 60_000)
                : user.lockedUntil,
          })
          .where(eq(users.id, user.id));
      }
      await recordAudit(ctx, {
        action: "auth.login.failed",
        targetType: "user",
        targetId: user?.id ?? email,
        metadata: { email },
      });
      throw new AppError("UNAUTHORIZED", "Invalid email or password", 401);
    }
    if (user.status !== "active") {
      throw new AppError("FORBIDDEN", "User is not active", 403);
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new AppError("FORBIDDEN", "Account is temporarily locked", 403);
    }
    if (user.mfaSecret && user.mfaEnabledAt) {
      const code = mfaVerifySchema.safeParse({ code: params.mfaCode });
      if (!code.success || !verifyMfaCode(user.mfaSecret, code.data.code)) {
        throw new AppError("UNAUTHORIZED", "Valid MFA code required", 401);
      }
    }

    await db
      .update(users)
      .set({ failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(users.id, user.id));

    const meta = requestMeta(ctx);
    return issueSession(
      ctx,
      user,
      typeof meta.userAgent === "string" ? meta.userAgent : undefined,
      typeof meta.ipAddress === "string" ? meta.ipAddress : undefined,
    );
  },

  async refresh(ctx: Context) {
    const input = refreshRequestSchema.parse(ctx.params);
    const tokenHash = hashSecret(input.refreshToken);
    const found = await db
      .select()
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.tokenHash, tokenHash),
          isNull(refreshTokens.revokedAt),
          gt(refreshTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);
    const stored = found[0];
    if (!stored) throw new AppError("UNAUTHORIZED", "Invalid or expired refresh token", 401);

    const userRows = await db.select().from(users).where(eq(users.id, stored.userId)).limit(1);
    const user = userRows[0];
    if (user?.status !== "active") {
      throw new AppError("UNAUTHORIZED", "Invalid refresh token", 401);
    }

    const nextToken = generateOpaqueToken("ffrt");
    const expiresAt = new Date(Date.now() + durationMs(env.REFRESH_TOKEN_EXPIRES_IN));
    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(refreshTokens)
        .values({
          userId: user.id,
          tokenHash: hashSecret(nextToken),
          expiresAt,
          userAgent: stored.userAgent,
          ipAddress: stored.ipAddress,
        })
        .returning({ id: refreshTokens.id });
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date(), replacedById: inserted[0]?.id ?? null })
        .where(eq(refreshTokens.id, stored.id));
    });

    return {
      accessToken: await signToken(user),
      refreshToken: nextToken,
      expiresIn: Math.floor(durationMs(env.JWT_EXPIRES_IN) / 1000),
    };
  },

  async logout(ctx: Context) {
    const input = refreshRequestSchema.parse(ctx.params);
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.tokenHash, hashSecret(input.refreshToken)));
    await recordAudit(ctx, {
      action: "auth.logout",
      targetType: "session",
      targetId: hashSecret(input.refreshToken).slice(0, 16),
    });
    return { loggedOut: true };
  },

  async requestPasswordReset(ctx: Context) {
    const input = passwordResetRequestSchema.parse(ctx.params);
    const email = input.email.toLowerCase().trim();
    const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = found[0];
    if (!user) return { accepted: true };
    const token = generateOpaqueToken("ffpr");
    await db.insert(authTokens).values({
      userId: user.id,
      tokenHash: hashSecret(token),
      type: "password_reset",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    await recordAudit(ctx, {
      action: "auth.password_reset.requested",
      targetType: "user",
      targetId: user.id,
    });
    return {
      accepted: true,
      devToken: env.NODE_ENV === "production" ? undefined : token,
    };
  },

  async resetPassword(ctx: Context) {
    const input = confirmPasswordResetSchema.parse(ctx.params);
    const tokenHash = hashSecret(input.token);
    const found = await db
      .select()
      .from(authTokens)
      .where(
        and(
          eq(authTokens.tokenHash, tokenHash),
          eq(authTokens.type, "password_reset"),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);
    const stored = found[0];
    if (!stored) throw new AppError("UNAUTHORIZED", "Invalid or expired reset token", 401);

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash: hashPassword(input.password),
          failedLoginAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(users.id, stored.userId));
      await tx.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, stored.id));
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.userId, stored.userId));
    });
    await recordAudit(ctx, {
      action: "auth.password_reset.completed",
      targetType: "user",
      targetId: stored.userId,
    });
    return { reset: true };
  },

  async verifyEmail(ctx: Context) {
    const input = verifyEmailRequestSchema.parse(ctx.params);
    const tokenHash = hashSecret(input.token);
    const found = await db
      .select()
      .from(authTokens)
      .where(
        and(
          eq(authTokens.tokenHash, tokenHash),
          eq(authTokens.type, "email_verification"),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);
    const stored = found[0];
    if (!stored) throw new AppError("UNAUTHORIZED", "Invalid or expired verification token", 401);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ emailVerifiedAt: new Date() })
        .where(eq(users.id, stored.userId));
      await tx.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, stored.id));
    });
    await recordAudit(ctx, {
      action: "auth.email_verified",
      targetType: "user",
      targetId: stored.userId,
    });
    return { verified: true };
  },

  async enableMfa(ctx: Context) {
    const auth = await authenticate(ctx);
    const secretBase32 = generateTotpSecret();
    await db.update(users).set({ mfaSecret: secretBase32 }).where(eq(users.id, auth.user.id));
    await recordAudit(ctx, {
      action: "auth.mfa.enabled_pending",
      targetType: "user",
      targetId: auth.user.id,
    });
    return {
      secret: secretBase32,
      otpauthUri: `otpauth://totp/${encodeURIComponent(env.MFA_ISSUER)}:${encodeURIComponent(auth.user.email)}?secret=${secretBase32}&issuer=${encodeURIComponent(env.MFA_ISSUER)}`,
    };
  },

  async verifyMfa(ctx: Context) {
    const auth = await authenticate(ctx);
    const input = mfaVerifySchema.parse(ctx.params);
    const found = await db.select().from(users).where(eq(users.id, auth.user.id)).limit(1);
    const user = found[0];
    if (!user?.mfaSecret) throw new AppError("VALIDATION_ERROR", "MFA is not enabled", 400);
    if (!verifyMfaCode(user.mfaSecret, input.code)) {
      throw new AppError("UNAUTHORIZED", "Invalid MFA code", 401);
    }
    await db.update(users).set({ mfaEnabledAt: new Date() }).where(eq(users.id, user.id));
    await recordAudit(ctx, {
      action: "auth.mfa.verified",
      targetType: "user",
      targetId: user.id,
    });
    return { enabled: true };
  },

  async disableMfa(ctx: Context) {
    const auth = await authenticate(ctx);
    const input = mfaVerifySchema.parse(ctx.params);
    const found = await db.select().from(users).where(eq(users.id, auth.user.id)).limit(1);
    const user = found[0];
    if (!user?.mfaSecret) return { enabled: false };
    if (!verifyMfaCode(user.mfaSecret, input.code)) {
      throw new AppError("UNAUTHORIZED", "Invalid MFA code", 401);
    }
    await db
      .update(users)
      .set({ mfaSecret: null, mfaEnabledAt: null })
      .where(eq(users.id, user.id));
    await recordAudit(ctx, {
      action: "auth.mfa.disabled",
      targetType: "user",
      targetId: user.id,
    });
    return { enabled: false };
  },

  async get(ctx: Context<{ id: string }>) {
    const auth = await authenticate(ctx);
    const id = ctx.params.id;
    if (id !== auth.user.id) {
      throw new AppError("FORBIDDEN", "You can only read your own profile", 403);
    }
    const found = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const user = found[0];
    if (!user) throw notFound("User");
    return publicUser(user);
  },

  async getProfile(ctx: Context) {
    const auth = await authenticate(ctx);
    const found = await db.select().from(users).where(eq(users.id, auth.user.id)).limit(1);
    const user = found[0];
    if (!user) throw notFound("User");
    return publicUser(user);
  },

  async exists(ctx: Context<{ id: string }>) {
    assertInternalCall(ctx);
    return userExists(ctx.params.id);
  },

  async memberOrganizations(ctx: Context<{ userId?: string }>) {
    const auth = await authenticate(ctx);
    const userId = ctx.params.userId ?? auth.user.id;
    if (userId !== auth.user.id) assertInternalCall(ctx);
    const rows = await db
      .select({
        organizationId: organizationMembers.organizationId,
        role: organizationMembers.role,
      })
      .from(organizationMembers)
      .where(eq(organizationMembers.userId, userId));
    return rows;
  },
};
