import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Call = { url: string; init: RequestInit | undefined };

function envelope(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function success(data: unknown, requestId = "ok-request"): Response {
  return envelope(
    {
      success: true,
      data,
      meta: { requestId, timestamp: "2026-11-29T00:00:00.000Z" },
    },
    200,
  );
}

function unauthorized(message: string, requestId: string): Response {
  return envelope(
    {
      success: false,
      error: { code: "UNAUTHORIZED", message },
      meta: { requestId, timestamp: "2026-11-29T00:00:00.000Z" },
    },
    401,
  );
}

function stubStorage(initial: Record<string, string>): Map<string, string> {
  const values = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  });
  return values;
}

function authorizationOf(call: Call | undefined): string | null {
  if (!call) return null;
  return new Headers(call.init?.headers).get("authorization");
}

function initialSession(): Record<string, string> {
  return {
    "finflow.accessToken": "expired",
    "finflow.refreshToken": "refresh-1",
    "finflow.user": JSON.stringify({
      id: "user-1",
      email: "owner@example.com",
      fullName: null,
      status: "active",
      createdAt: "2026-11-29T00:00:00.000Z",
    }),
  };
}

describe("web API refresh interceptor", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rotates the token once and retries the original request", async () => {
    const store = stubStorage(initialSession());
    const calls: Call[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });

      if (url === "/api/v1/auth/refresh") {
        return success({ accessToken: "fresh", refreshToken: "refresh-2", expiresIn: 900 });
      }
      if (authorizationOf({ url, init }) === "Bearer expired") {
        return unauthorized("Invalid or expired access token", "old-request");
      }
      return success([{ id: "org-1" }], "retry-request");
    });
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../../apps/web/src/lib/api");
    const { session } = await import("../../apps/web/src/lib/session");

    const result = await api.get<Array<{ id: string }>>("/organizations");

    expect(result.data).toEqual([{ id: "org-1" }]);
    expect(calls.map((call) => call.url)).toEqual([
      "/api/v1/organizations",
      "/api/v1/auth/refresh",
      "/api/v1/organizations",
    ]);
    expect(authorizationOf(calls[0])).toBe("Bearer expired");
    expect(authorizationOf(calls[2])).toBe("Bearer fresh");
    expect(store.get("finflow.accessToken")).toBe("fresh");
    expect(store.get("finflow.refreshToken")).toBe("refresh-2");
    expect(session.token.value).toBe("fresh");
    expect(session.refreshToken.value).toBe("refresh-2");
  });

  it("shares one refresh across parallel 401 responses", async () => {
    stubStorage(initialSession());
    const calls: Call[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });

      if (url === "/api/v1/auth/refresh") {
        await Promise.resolve();
        return success({ accessToken: "fresh", refreshToken: "refresh-2", expiresIn: 900 });
      }
      if (authorizationOf({ url, init }) === "Bearer expired") {
        return unauthorized("Invalid or expired access token", "old-request");
      }
      return success({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../../apps/web/src/lib/api");

    await Promise.all([api.get("/organizations"), api.get("/transactions")]);

    expect(calls.filter((call) => call.url === "/api/v1/auth/refresh")).toHaveLength(1);
    expect(
      calls.filter((call) => authorizationOf(call) === "Bearer fresh").length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("clears the session when the refresh token is rejected", async () => {
    const store = stubStorage(initialSession());
    const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/auth/refresh") {
        return unauthorized("Invalid or expired refresh token", "refresh-failed");
      }
      return unauthorized("Invalid or expired access token", "old-request");
    });
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../../apps/web/src/lib/api");
    const { session } = await import("../../apps/web/src/lib/session");

    await expect(api.get("/organizations")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      code: "UNAUTHORIZED",
      message: "Invalid or expired access token",
      requestId: "old-request",
    });
    expect(session.token.value).toBe("");
    expect(session.refreshToken.value).toBe("");
    expect(session.user.value).toBeNull();
    expect(store.has("finflow.accessToken")).toBe(false);
    expect(store.has("finflow.refreshToken")).toBe(false);
  });
});
