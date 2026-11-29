import { describe, expect, it } from "vitest";
import {
  rangeQuerySchema,
  scopedQuerySchema,
  snapshotListQuerySchema,
  snapshotQuerySchema,
} from "../../apps/analytics/src/schemas.js";
import {
  getUsageSchema,
  planCodeParamsSchema,
  recordUsageSchema,
  subscribeSchema,
} from "../../apps/billing/src/schemas.js";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

describe("analytics request schemas", () => {
  it("requires UUID organization ids for scoped reads", () => {
    expect(scopedQuerySchema.parse({ organizationId: ORG_ID })).toEqual({ organizationId: ORG_ID });
    expect(scopedQuerySchema.parse({})).toEqual({});
    expect(() => scopedQuerySchema.parse({ organizationId: "org-1" })).toThrow();
  });

  it("validates YYYY-MM-DD ranges", () => {
    expect(
      rangeQuerySchema.parse({ organizationId: ORG_ID, from: "2026-01-01", to: "2026-01-31" }),
    ).toMatchObject({ from: "2026-01-01" });
    expect(() => rangeQuerySchema.parse({ from: "01/01/2026" })).toThrow();
    expect(() => rangeQuerySchema.parse({ from: "yesterday" })).toThrow();
  });

  it("rejects overflow calendar dates", () => {
    expect(() => rangeQuerySchema.parse({ from: "2026-02-30" })).toThrow();
  });

  it("requires an organization for snapshot refresh and defaults list pagination", () => {
    expect(() => snapshotQuerySchema.parse({})).toThrow();
    expect(snapshotQuerySchema.parse({ organizationId: ORG_ID })).toMatchObject({
      organizationId: ORG_ID,
    });
    expect(snapshotListQuerySchema.parse({})).toEqual({ limit: 20, offset: 0 });
    expect(snapshotListQuerySchema.parse({ limit: "5" })).toMatchObject({ limit: 5 });
  });
});

describe("billing request schemas", () => {
  it("validates plan codes and subscription payloads", () => {
    expect(planCodeParamsSchema.parse({ code: "pro_monthly" })).toEqual({ code: "pro_monthly" });
    expect(() => planCodeParamsSchema.parse({ code: "Pro Monthly" })).toThrow();
    expect(subscribeSchema.parse({ organizationId: ORG_ID, planCode: "pro" })).toMatchObject({
      planCode: "pro",
    });
    expect(() => subscribeSchema.parse({ organizationId: "org-1", planCode: "pro" })).toThrow();
  });

  it("requires an idempotency key and positive integer usage quantities", () => {
    const usage = recordUsageSchema.parse({
      organizationId: ORG_ID,
      metric: "payments.count",
      quantity: 3,
      idempotencyKey: "usage-2026-11-29-001",
    });
    expect(usage).toMatchObject({ quantity: 3 });
    expect(() =>
      recordUsageSchema.parse({
        organizationId: ORG_ID,
        metric: "payments.count",
        quantity: 0,
        idempotencyKey: "usage-2026-11-29-001",
      }),
    ).toThrow();
    expect(() =>
      recordUsageSchema.parse({ organizationId: ORG_ID, metric: "payments.count", quantity: 1 }),
    ).toThrow();
  });

  it("accepts optional metric filters and ISO period bounds", () => {
    expect(getUsageSchema.parse({ organizationId: ORG_ID, metric: "tokens" })).toMatchObject({
      metric: "tokens",
    });
    expect(() =>
      getUsageSchema.parse({ organizationId: ORG_ID, periodStart: "not-a-date" }),
    ).toThrow();
  });
});
