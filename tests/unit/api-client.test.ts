import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, FinFlowApiClient } from "../../apps/cli/src/lib/api.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function jsonEnvelope(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requestCall(mock: ReturnType<typeof vi.fn>): { url: string; init: RequestInit } {
  const call = mock.mock.calls[0] as [string, RequestInit] | undefined;
  expect(call).toBeDefined();
  return { url: call?.[0] ?? "", init: call?.[1] ?? {} };
}

function headersOf(init: RequestInit): Record<string, string> {
  return (init.headers ?? {}) as Record<string, string>;
}

describe("FinFlowApiClient envelopes", () => {
  it("unwraps success envelopes and sends the bearer token", async () => {
    vi.stubEnv("FINFLOW_CLI_TOKEN", "unit-test-token");
    const fetchMock = vi.fn().mockResolvedValue(
      jsonEnvelope(
        {
          success: true,
          data: { id: "payment-1" },
          meta: { requestId: "req-1", timestamp: "2026-11-29T00:00:00.000Z" },
        },
        200,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = new FinFlowApiClient("http://127.0.0.1:8080/api/v1");
    const result = await client.post("/payments", { amountMinor: "1250" });

    expect(result).toEqual({
      status: 200,
      data: { id: "payment-1" },
      meta: { requestId: "req-1", timestamp: "2026-11-29T00:00:00.000Z" },
    });
    const { url, init } = requestCall(fetchMock);
    expect(url).toBe("http://127.0.0.1:8080/api/v1/payments");
    expect(init.method).toBe("POST");
    expect(headersOf(init)).toMatchObject({
      authorization: "Bearer unit-test-token",
      "content-type": "application/json",
    });
    expect(init.body).toBe(JSON.stringify({ amountMinor: "1250" }));
  });

  it("throws ApiError with the failure code, status and body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonEnvelope(
          {
            success: false,
            error: { code: "FORBIDDEN", message: "No access" },
            meta: { requestId: "req-2", timestamp: "2026-11-29T00:00:00.000Z" },
          },
          403,
        ),
      ),
    );

    const client = new FinFlowApiClient("http://127.0.0.1:8080");
    await expect(client.get("/payments")).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      code: "FORBIDDEN",
      message: "No access",
    });
  });

  it("rejects responses that are not envelopes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonEnvelope({ hello: "world" }, 200)));
    const client = new FinFlowApiClient("http://127.0.0.1:8080");

    await expect(client.get("/auth/me")).rejects.toMatchObject({
      name: "ApiError",
      code: "INVALID_RESPONSE",
    });
    expect(ApiError).toBeTypeOf("function");
  });

  it("returns raw text from unversioned root endpoints", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("finflow_http_requests_total 3", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new FinFlowApiClient("http://127.0.0.1:8080/api/v1");
    const result = await client.get<string>("/metrics", {}, true);

    expect(result.data).toContain("finflow_http_requests_total");
    expect(requestCall(fetchMock).url).toBe("http://127.0.0.1:8080/metrics");
  });
});
