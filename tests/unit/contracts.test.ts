import {
  apiErrorSchema,
  apiSuccessSchema,
  errorCodes,
  failure,
  ledgerAccountCreateSchema,
  ledgerEntryListQuerySchema,
  loginRequestSchema,
  mfaVerifySchema,
  organizationCreateSchema,
  paginationSchema,
  paymentCreateSchema,
  registerRequestSchema,
  success,
  transactionReversalSchema,
} from "@finflow/contracts";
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

  it("validates registration and login payloads", () => {
    expect(
      registerRequestSchema.parse({
        email: "user@example.test",
        password: "long-enough-password",
        fullName: "Ada Lovelace",
      }),
    ).toMatchObject({ email: "user@example.test" });
    expect(() =>
      registerRequestSchema.parse({ email: "not-an-email", password: "short" }),
    ).toThrow();
    expect(loginRequestSchema.parse({ email: "user@example.test", password: "x" })).toMatchObject({
      password: "x",
    });
    expect(() => loginRequestSchema.parse({ email: "user@example.test" })).toThrow();
  });

  it("validates organization, ledger and reversal payloads", () => {
    expect(organizationCreateSchema.parse({ name: "Acme", slug: "acme-1" })).toMatchObject({
      slug: "acme-1",
    });
    expect(() => organizationCreateSchema.parse({ name: "Acme", slug: "ACME" })).toThrow();
    expect(() => organizationCreateSchema.parse({ name: "", slug: "acme" })).toThrow();

    expect(
      ledgerAccountCreateSchema.parse({
        ownerId: "user-1",
        currency: "USD",
        type: "asset",
        name: "Cash",
      }),
    ).toMatchObject({ type: "asset" });
    expect(() =>
      ledgerAccountCreateSchema.parse({
        ownerId: "user-1",
        currency: "usd",
        type: "asset",
        name: "Cash",
      }),
    ).toThrow();

    expect(ledgerEntryListQuerySchema.parse({ accountId: "acc-1" })).toEqual({
      accountId: "acc-1",
      limit: 20,
      offset: 0,
    });
    expect(ledgerEntryListQuerySchema.parse({ accountId: "acc-1", limit: "50" })).toMatchObject({
      limit: 50,
    });
    expect(() => ledgerEntryListQuerySchema.parse({ accountId: "acc-1", limit: "999" })).toThrow();

    expect(
      transactionReversalSchema.parse({ transactionId: "tx-1", reason: "duplicate" }),
    ).toMatchObject({ reason: "duplicate" });
    expect(() => transactionReversalSchema.parse({ transactionId: "tx-1", reason: "" })).toThrow();
  });

  it("coerces pagination and validates MFA codes", () => {
    expect(paginationSchema.parse({ limit: 1, offset: 0, total: 2 })).toEqual({
      limit: 1,
      offset: 0,
      total: 2,
    });
    expect(() => paginationSchema.parse({ limit: 0, offset: 0, total: 2 })).toThrow();
    expect(mfaVerifySchema.parse({ code: "123456" })).toEqual({ code: "123456" });
    expect(() => mfaVerifySchema.parse({ code: "12345" })).toThrow();
  });

  it("round-trips both envelope shapes through the envelope schemas", () => {
    const successSchema = apiSuccessSchema(paginationSchema);
    const ok = success({ limit: 20, offset: 0, total: 1 }, "req-ok");
    const bad = failure(errorCodes.FORBIDDEN, "Denied", "req-bad", { org: "org-1" });

    expect(successSchema.parse(ok)).toEqual(ok);
    expect(apiErrorSchema.parse(bad)).toEqual(bad);
    expect(() => successSchema.parse(bad)).toThrow();
    expect(() => apiErrorSchema.parse(ok)).toThrow();
  });

  it("generates request ids and timestamps when callers omit them", () => {
    const ok = success(null);
    const bad = failure("INTERNAL", "Boom");
    expect(ok.meta.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number.isNaN(Date.parse(ok.meta.timestamp))).toBe(false);
    expect(bad.meta.requestId).not.toBe(ok.meta.requestId);
    expect(bad.error).toEqual({ code: "INTERNAL", message: "Boom" });
  });
});
