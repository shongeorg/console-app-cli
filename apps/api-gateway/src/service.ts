import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { env } from "@finflow/config";
import { failure, success } from "@finflow/contracts";
import { actionDurationSeconds, httpRequestsTotal, renderMetrics } from "@finflow/observability";
import { createHealthActions } from "@finflow/shared";
import type { Context, ServiceSchema } from "moleculer";
import ApiGateway from "moleculer-web";

type GatewayRequest = IncomingMessage & { path?: string };
type GatewayError = {
  code?: string | number;
  name?: string;
  status?: number;
  message?: string;
};

const whitelist = [
  "api-gateway.*",
  "identity.*",
  "organization.*",
  "payments.*",
  "transactions.*",
  "ledger.*",
  "analytics.*",
  "api-keys.*",
  "integrations.*",
  "webhooks.*",
  "realtime.*",
  "billing.*",
  "notifications.*",
];

function header(req: GatewayRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function routePath(req: GatewayRequest): string {
  return (req.url ?? "/").split("?")[0] || "/";
}

function errorStatus(error: GatewayError): number {
  if (typeof error.status === "number" && error.status >= 400 && error.status < 600) {
    return error.status;
  }
  if (typeof error.code === "number" && error.code >= 400 && error.code < 600) {
    return error.code;
  }
  if (error.name === "ZodError") return 400;
  return error.code === "NOT_FOUND" ? 404 : 500;
}

function errorCode(error: GatewayError): string {
  if (error.name === "ZodError") return "VALIDATION_ERROR";
  if (typeof error.code === "number") {
    const names: Record<number, string> = {
      400: "BAD_REQUEST",
      401: "UNAUTHORIZED",
      403: "FORBIDDEN",
      404: "NOT_FOUND",
      409: "CONFLICT",
      422: "VALIDATION_ERROR",
    };
    return names[error.code] ?? `HTTP_${error.code}`;
  }
  return error.code ?? "INTERNAL";
}

function countRequest(req: GatewayRequest, status: number | string): void {
  httpRequestsTotal.inc({
    method: req.method ?? "GET",
    route: routePath(req),
    status: String(status),
  });
}

function onBeforeCall(ctx: Context, _route: unknown, req: GatewayRequest): void {
  const requestMeta = ctx.meta as Record<string, unknown>;
  requestMeta.requestId = header(req, "x-request-id") ?? randomUUID();
  requestMeta.correlationId =
    header(req, "x-correlation-id") ?? header(req, "x-request-id") ?? requestMeta.requestId;
  requestMeta.actionStartedAt = process.hrtime.bigint();
}

function onAfterCall(
  ctx: Context,
  _route: unknown,
  req: GatewayRequest,
  res: ServerResponse,
  data: unknown,
): unknown {
  const requestMeta = ctx.meta as Record<string, unknown>;
  const startedAt = requestMeta.actionStartedAt as bigint | undefined;
  if (startedAt) {
    actionDurationSeconds.observe(
      { action: String(ctx.action?.name ?? "unknown") },
      Number(process.hrtime.bigint() - startedAt) / 1e9,
    );
  }
  countRequest(req, res.statusCode);
  if (routePath(req) === "/metrics") return data;
  return success(data, String(requestMeta.requestId ?? randomUUID()));
}

function errorHandler(req: GatewayRequest, res: ServerResponse, error: GatewayError): void {
  const status = errorStatus(error);
  const requestId = header(req, "x-request-id") ?? randomUUID();
  countRequest(req, status);
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(failure(errorCode(error), error.message ?? "Request failed", requestId)));
}

const routeHooks = { onBeforeCall, onAfterCall };

const apiRoutes = {
  path: "/api/v1",
  whitelist,
  autoAliases: false,
  aliases: {
    "POST /auth/register": "identity.register",
    "POST /auth/login": "identity.login",
    "GET /users/:id": "identity.get",

    "POST /organizations": "organization.create",
    "GET /organizations": "organization.list",
    "GET /organizations/:id": "organization.get",

    "POST /payments": "payments.create",
    "GET /payments": "payments.list",
    "GET /payments/:id": "payments.get",

    "GET /transactions": "transactions.list",
    "GET /transactions/:id": "transactions.get",

    "POST /ledger/accounts": "ledger.createAccount",
    "GET /ledger/accounts": "ledger.listAccounts",
    "GET /ledger/accounts/:id": "ledger.getAccount",
    "GET /ledger/entries": "ledger.listEntries",

    "GET /analytics/overview": "analytics.overview",

    "GET /integrations": "integrations.health",
    "GET /webhooks": "webhooks.health",
    "GET /billing/subscription": "billing.health",
  },
  ...routeHooks,
};

const rootRoutes = {
  path: "/",
  whitelist,
  autoAliases: false,
  aliases: {
    "GET /health": "api-gateway.health",
    "GET /ready": "api-gateway.ready",
    "GET /metrics": "api-gateway.metrics",
    "GET /services": "api-gateway.services",
  },
  ...routeHooks,
};

export const gatewayService: ServiceSchema = {
  name: "api-gateway",
  mixins: [ApiGateway as unknown as ServiceSchema],
  settings: {
    port: env.PORT,
    cors: {
      origin: "*",
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id", "X-Correlation-Id"],
    },
    onError: errorHandler,
    routes: [rootRoutes, apiRoutes],
  } as NonNullable<ServiceSchema["settings"]>,
  ...({ errorHandler } as Record<string, unknown>),
  actions: {
    ...createHealthActions("api-gateway"),
    async metrics(ctx: Context) {
      const requestMeta = ctx.meta as Record<string, unknown>;
      requestMeta.$responseType = "text/plain; version=0.0.4; charset=utf-8";
      return renderMetrics();
    },
    async services() {
      const local = this.broker.services.map((service) => ({
        name: service.name,
        version: String(service.version ?? "1"),
      }));
      return { services: local, nodeID: this.broker.nodeID, namespace: env.MOLECULER_NAMESPACE };
    },
  },
};
