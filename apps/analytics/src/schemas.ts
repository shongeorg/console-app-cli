import { z } from "zod";

const organizationId = z.string().uuid();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a YYYY-MM-DD date")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Invalid calendar date");

export const scopedQuerySchema = z.object({
  organizationId: organizationId.optional(),
});

export const rangeQuerySchema = z.object({
  organizationId: organizationId.optional(),
  from: day.optional(),
  to: day.optional(),
});

export const snapshotQuerySchema = z.object({
  organizationId,
  periodStart: day.optional(),
  periodEnd: day.optional(),
});

export const snapshotListQuerySchema = z.object({
  organizationId: organizationId.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
