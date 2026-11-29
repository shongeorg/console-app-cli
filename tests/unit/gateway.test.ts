import { describe, expect, it, vi } from "vitest";

// The gateway imports @finflow/shared for health actions; prevent a DB pool.
vi.mock("@finflow/database", () => ({
  db: {},
  pool: {},
  users: {},
  organizationMembers: {},
}));

import { gatewayService } from "../../apps/api-gateway/src/service.js";

type GatewayError = {
  name?: string;
  code?: string | number;
  status?: number;
  message?: string;
  details?: unknown;
};

type MockRequest = {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
};

class MockResponse {
  headersSent = false;
  status: number | undefined;
  headers: Record<string, string> | undefined;
  body: string | undefined;

  writeHead(status: number, headers: Record<string, string>): this {
    this.status = status;
    this.headers = headers;
    this.headersSent = true;
    return this;
  }

  end(body: string): void {
    this.body = body;
  }
}

type GatewaySettings = {
  onError?: (req: MockRequest, res: MockResponse, error: GatewayError) => void;
  routes?: readonly {
    path?: string;
    whitelist?: readonly string[];
    aliases?: Readonly<Record<string, string>>;
  }[];
};

const settings = gatewayService.settings as GatewaySettings | undefined;

function handleError(error: GatewayError, request: Partial<MockRequest> = {}): MockResponse {
  const req: MockRequest = {
    method: "POST",
    url: "/api/v1/payments",
    headers: {},
    ...request,
  };
  const res = new MockResponse();
  const onError = settings?.onError;
  expect(onError).toBeTypeOf("function");
  onError?.(req, res, error);
  return res;
}

describe("gateway error mapping", () => {
  it("maps Zod validation failures to 400 VALIDATION_ERROR", () => {
    const res = handleError({ name: "ZodError", message: "Invalid input", code: "SOME_CODE" });

    expect(res.status).toBe(400);
    expect(res.headers).toMatchObject({ "content-type": "application/json; charset=utf-8" });
    expect(JSON.parse(res.body ?? "{}")).toMatchObject({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Invalid input" },
    });
  });

  it("prefers an explicit status, then numeric codes, then named codes", () => {
    expect(handleError({ status: 503, code: 404 }).status).toBe(503);
    expect(handleError({ code: 422 }).status).toBe(422);
    expect(handleError({ code: "NOT_FOUND" }).status).toBe(404);
    expect(handleError({ code: "QUOTA_EXCEEDED" }).status).toBe(429);
    expect(handleError({ message: "Boom" }).status).toBe(500);
  });

  it("maps numeric codes and preserves application error codes", () => {
    expect(JSON.parse(handleError({ code: 401 }).body ?? "{}").error.code).toBe("UNAUTHORIZED");
    expect(JSON.parse(handleError({ code: 403 }).body ?? "{}").error.code).toBe("FORBIDDEN");
    expect(JSON.parse(handleError({ code: 409 }).body ?? "{}").error.code).toBe("CONFLICT");
    expect(JSON.parse(handleError({ code: 418 }).body ?? "{}").error.code).toBe("HTTP_418");
    expect(JSON.parse(handleError({ code: "INSUFFICIENT_FUNDS" }).body ?? "{}").error.code).toBe(
      "INSUFFICIENT_FUNDS",
    );
    expect(JSON.parse(handleError({ message: "Boom" }).body ?? "{}").error.code).toBe("INTERNAL");
  });

  it("propagates request ids and refuses to write a second response", () => {
    const res = handleError(
      { status: 403, code: "FORBIDDEN", message: "No access" },
      { headers: { "x-request-id": "req-fixed" } },
    );

    const envelope = JSON.parse(res.body ?? "{}") as {
      success: boolean;
      error: { code: string; message: string };
      meta: { requestId: string; timestamp: string };
    };
    expect(envelope).toMatchObject({
      success: false,
      error: { code: "FORBIDDEN", message: "No access" },
      meta: { requestId: "req-fixed" },
    });
    expect(Number.isNaN(Date.parse(envelope.meta.timestamp))).toBe(false);

    settings?.onError?.(reqWithSentHeaders(), res, { message: "Too late" });
    expect(res.body).toBe(JSON.stringify(envelope));
  });

  it("does not include undefined error details in the envelope", () => {
    const envelope = JSON.parse(handleError({ message: "Plain" }).body ?? "{}") as {
      error: Record<string, unknown>;
    };
    expect(envelope.error).not.toHaveProperty("details");
  });

  it("preserves explicit error details", () => {
    const envelope = JSON.parse(
      handleError({ code: "QUOTA_EXCEEDED", details: { limit: 50, used: 50 } }).body ?? "{}",
    ) as { error: { details?: unknown } };
    expect(envelope.error.details).toEqual({ limit: 50, used: 50 });
  });
});

function reqWithSentHeaders(): MockRequest {
  return { url: "/api/v1/payments", headers: {} };
}

describe("gateway route configuration", () => {
  it("exposes the documented root and versioned aliases", () => {
    const routes = settings?.routes ?? [];
    expect(routes.map((route) => route.path)).toEqual(["/", "/api/v1"]);
    const aliases = routes.flatMap((route) => Object.keys(route.aliases ?? {}));
    expect(aliases).toEqual(
      expect.arrayContaining([
        "GET /health",
        "GET /ready",
        "GET /services",
        "GET /metrics",
        "POST /auth/register",
        "POST /auth/login",
        "GET /auth/me",
        "POST /organizations",
        "POST /ledger/accounts",
        "GET /ledger/entries",
        "GET /ledger/balances",
        "POST /payments",
        "GET /transactions",
        "GET /analytics/overview",
        "GET /billing/subscription",
        "GET /webhooks/endpoints",
      ]),
    );
  });

  it("whitelists all business services but no hidden outbox admin action", () => {
    const whitelist = settings?.routes?.flatMap((route) => [...(route.whitelist ?? [])]) ?? [];
    expect(whitelist).toEqual(expect.arrayContaining(["payments.*", "ledger.*", "transactions.*"]));
    const aliases = settings?.routes?.flatMap((route) => Object.keys(route.aliases ?? {})) ?? [];
    expect(aliases.some((alias) => alias.toLowerCase().includes("outbox"))).toBe(false);
  });
});
