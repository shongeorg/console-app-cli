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

  it("rejects signed, blank and whitespace-padded amounts", () => {
    for (const value of ["-1", "", " ", " 12", "12 ", "+12", "1e3", "1,250"]) {
      expect(() => parseMinorAmount(value)).toThrow(/integer string/);
    }
  });

  it("keeps large integer strings exact as bigint", () => {
    expect(parseMinorAmount("9007199254740993")).toBe(9_007_199_254_740_993n);
    expect(parseMinorAmount("0")).toBe(0n);
  });

  it("formats bigint and string inputs identically with grouping", () => {
    expect(formatMinorAmount("123456789", "USD")).toBe("$1,234,567.89");
    expect(formatMinorAmount(123_456_789n, "USD")).toBe("$1,234,567.89");
  });
});
