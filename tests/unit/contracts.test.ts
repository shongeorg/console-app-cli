import { failure, paymentCreateSchema, success } from "@finflow/contracts";
import { describe, expect, it } from "vitest";

describe("contracts", () => {
  it("accepts integer string amounts", () => {
    const parsed = paymentCreateSchema.parse({
      organizationId: "org-1",
      sourceAccountId: "acc-1",
      destinationAccountId: "acc-2",
      amountMinor: "1250",
      currency: "USD",
    });

    expect(parsed.amountMinor).toBe("1250");
  });

  it("rejects floating point amounts", () => {
    expect(() =>
      paymentCreateSchema.parse({
        sourceAccountId: "acc-1",
        destinationAccountId: "acc-2",
        amountMinor: "12.50",
        currency: "USD",
      }),
    ).toThrow();
  });

  it("builds unified envelopes", () => {
    const ok = success({ id: "payment-1" }, "req-1");
    const bad = failure("NOT_FOUND", "Payment not found", "req-2");

    expect(ok).toMatchObject({ success: true, meta: { requestId: "req-1" } });
    expect(bad).toMatchObject({
      success: false,
      error: { code: "NOT_FOUND", message: "Payment not found" },
    });
  });
});
