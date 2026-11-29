import { formatMinorAmount, parseMinorAmount } from "@finflow/shared";
import { describe, expect, it } from "vitest";

describe("money", () => {
  it("parses integer minor amounts", () => {
    expect(parseMinorAmount("1250")).toBe(1250n);
  });

  it("rejects decimals", () => {
    expect(() => parseMinorAmount("12.5")).toThrow();
  });

  it("formats without floating-point arithmetic", () => {
    expect(formatMinorAmount("1250", "USD")).toBe("$12.50");
  });
});
