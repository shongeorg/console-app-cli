import { describe, expect, it } from "vitest";
import { quotaDecision } from "../../apps/billing/src/redis.js";

describe("quota decisions", () => {
  it("allows any quantity when no plan limit is configured", () => {
    expect(quotaDecision({ used: 10_000, reserved: 1_000, quantity: 500, limit: null })).toEqual({
      allowed: true,
      used: 10_000,
      reserved: 1_000,
      projected: 11_500,
    });
  });

  it("counts durable usage and in-flight reservations", () => {
    const decision = quotaDecision({ used: 47, reserved: 2, quantity: 1, limit: 50 });
    expect(decision).toMatchObject({ allowed: true, projected: 50 });

    expect(quotaDecision({ used: 47, reserved: 3, quantity: 1, limit: 50 })).toMatchObject({
      allowed: false,
      projected: 51,
    });
  });

  it("rejects a quantity larger than the remaining quota", () => {
    expect(quotaDecision({ used: 0, reserved: 0, quantity: 51, limit: 50 }).allowed).toBe(false);
    expect(quotaDecision({ used: 0, reserved: 0, quantity: 50, limit: 50 }).allowed).toBe(true);
  });
});
