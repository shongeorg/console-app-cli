import { randomUUID } from "node:crypto";
import { z } from "zod";

export const errorCodes = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  INSUFFICIENT_FUNDS: "INSUFFICIENT_FUNDS",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  NOT_IMPLEMENTED: "NOT_IMPLEMENTED",
  INTERNAL: "INTERNAL",
} as const;

export type ErrorCode = (typeof errorCodes)[keyof typeof errorCodes];

const amountMinor = z
  .string()
  .regex(/^\d+$/, "amountMinor must be an integer string in minor currency units")
  .refine((value) => BigInt(value) > 0n, "amountMinor must be greater than zero");

const currency = z.string().regex(/^[A-Z]{3}$/, "currency must be a 3-letter uppercase ISO code");

export const registerRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(12, "password must contain at least 12 characters"),
  fullName: z.string().min(1).max(120).optional(),
});

export const loginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const organizationCreateSchema = z.object({
  name: z.string().min(1).max(160),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, "slug must contain lowercase letters, digits and hyphens"),
});

export const paymentCreateSchema = z.object({
  sourceAccountId: z.string().min(1),
  destinationAccountId: z.string().min(1),
  amountMinor,
  currency,
  description: z.string().max(280).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export const paymentListQuerySchema = z.object({
  status: z.enum(["pending", "completed", "failed", "refunded"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const transactionListQuerySchema = z.object({
  status: z.enum(["pending", "posted", "failed", "reversed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const ledgerAccountCreateSchema = z.object({
  ownerId: z.string().min(1),
  currency,
  type: z.enum(["asset", "liability", "equity", "income", "expense"]),
  name: z.string().min(1).max(160),
});

export const ledgerEntryListQuerySchema = z.object({
  accountId: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const refreshRequestSchema = z.object({ refreshToken: z.string().min(10) });
export const verifyEmailRequestSchema = z.object({ token: z.string().min(10) });
export const passwordResetRequestSchema = z.object({ email: z.string().email() });
export const confirmPasswordResetSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(12),
});
export const mfaVerifySchema = z.object({ code: z.string().regex(/^\d{6}$/) });

export const apiKeyCreateSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string().min(1).max(120),
  scopes: z.array(z.string().min(1)).max(50).default([]),
  rateLimit: z.number().int().min(1).max(100000).default(1000),
  ipAllowlist: z.array(z.string().min(1)).max(50).default([]),
  expiresAt: z.coerce.date().optional(),
});

export const paymentAuthorizeSchema = z.object({ paymentId: z.string().min(1) });
export const paymentCaptureSchema = z.object({ paymentId: z.string().min(1) });
export const paymentCancelSchema = z.object({
  paymentId: z.string().min(1),
  reason: z.string().max(280).optional(),
});
export const paymentRefundSchema = z.object({
  paymentId: z.string().min(1),
  amountMinor: z.string().regex(/^\d+$/).optional(),
  reason: z.string().max(280).optional(),
});
export const transactionReversalSchema = z.object({
  transactionId: z.string().min(1),
  reason: z.string().min(1).max(280),
});
export const ledgerBalanceQuerySchema = z.object({ accountId: z.string().min(1).optional() });
export const analyticsQuerySchema = z.object({
  organizationId: z.string().min(1),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const paginationSchema = z.object({
  limit: z.number().int().min(1),
  offset: z.number().int().min(0),
  total: z.number().int().min(0),
});

export const apiSuccessSchema = <T extends z.ZodType>(data: T) =>
  z.object({
    success: z.literal(true),
    data,
    meta: z.object({
      requestId: z.string(),
      timestamp: z.string(),
    }),
  });

export const apiErrorSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
  meta: z.object({
    requestId: z.string(),
    timestamp: z.string(),
  }),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type OrganizationCreate = z.infer<typeof organizationCreateSchema>;
export type PaymentCreate = z.infer<typeof paymentCreateSchema>;
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;
export type TransactionListQuery = z.infer<typeof transactionListQuerySchema>;
export type LedgerAccountCreate = z.infer<typeof ledgerAccountCreateSchema>;
export type LedgerEntryListQuery = z.infer<typeof ledgerEntryListQuerySchema>;

export type ApiSuccess<T> = {
  success: true;
  data: T;
  meta: { requestId: string; timestamp: string };
};

export type ApiFailure = {
  success: false;
  error: { code: string; message: string; details?: unknown };
  meta: { requestId: string; timestamp: string };
};

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

export function success<T>(data: T, requestId: string = randomUUID()): ApiSuccess<T> {
  return {
    success: true,
    data,
    meta: { requestId, timestamp: new Date().toISOString() },
  };
}

export function failure(
  code: string,
  message: string,
  requestId: string = randomUUID(),
  details?: unknown,
): ApiFailure {
  return {
    success: false,
    error: details === undefined ? { code, message } : { code, message, details },
    meta: { requestId, timestamp: new Date().toISOString() },
  };
}
