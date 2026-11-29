import { describe, expect, it } from "vitest";
import { FinFlowApiClient } from "../../apps/cli/src/lib/api";

describe("FinFlowApiClient", () => {
  it("splits root and versioned URLs", () => {
    const client = new FinFlowApiClient("http://127.0.0.1:8080/api/v1");
    expect(client.apiUrl).toBe("http://127.0.0.1:8080/api/v1");
    expect(client.rootUrl).toBe("http://127.0.0.1:8080");
  });

  it("appends the version prefix when needed", () => {
    const client = new FinFlowApiClient("http://127.0.0.1:3000");
    expect(client.apiUrl).toBe("http://127.0.0.1:3000/api/v1");
  });

  it("rejects non-local API URLs", () => {
    expect(() => new FinFlowApiClient("https://api.example.com")).toThrow(/local host/);
  });
});
