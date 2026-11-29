import { z } from "zod";

const organizationId = z.string().uuid();
const planCode = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_.-]*$/, "planCode must be a lowercase plan code");
const metric = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_.:-]*$/, "metric must be a lowercase metric name");
const isoDateTime = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), "Expected an ISO date-time string");

export const planCodeParamsSchema = z.object({ code: planCode });

export const subscribeSchema = z.object({
  organizationId,
  planCode,
  trialDays: z.number().int().min(0).max(3650).optional(),
});

export const subscriptionParamsSchema = z.object({ organizationId });

export const subscriptionByIdSchema = z.object({ id: z.string().uuid() });

export const changePlanSchema = z.object({ organizationId, planCode });

export const recordUsageSchema = z.object({
  organizationId,
  metric,
  quantity: z.number().int().min(1).max(1_000_000_000),
  idempotencyKey: z.string().min(8).max(128),
  periodStart: isoDateTime.optional(),
  periodEnd: isoDateTime.optional(),
});

export const getUsageSchema = z.object({
  organizationId,
  metric: metric.optional(),
  periodStart: isoDateTime.optional(),
  periodEnd: isoDateTime.optional(),
});

export const listInvoicesSchema = z.object({
  organizationId,
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const checkLimitSchema = z.object({
  organizationId,
  metric,
  quantity: z.number().int().min(1).max(1_000_000_000).default(1),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export const quotaReservationSchema = z.object({
  organizationId,
  metric,
  idempotencyKey: z.string().min(8).max(128),
  periodEnd: isoDateTime.optional(),
});

export const renewDueSchema = z.object({
  organizationId: organizationId.optional(),
  now: isoDateTime.optional(),
});
