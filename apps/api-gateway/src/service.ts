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
  details?: unknown;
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
  "audit.*",
  "integrations.*",
  "webhooks.*",
  "realtime.health",
  "realtime.ready",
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

// Custom AppError.status is not preserved across the Moleculer transporter;
// the string error code is. Map it here so RBAC/tenant failures keep their status.
const codeStatuses: Record<string, number> = {
  BAD_REQUEST: 400,
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  QUOTA_EXCEEDED: 429,
  SERVICE_UNAVAILABLE: 503,
};

function errorStatus(error: GatewayError): number {
  if (typeof error.status === "number" && error.status >= 400 && error.status < 600) {
    return error.status;
  }
  if (typeof error.code === "number" && error.code >= 400 && error.code < 600) {
    return error.code;
  }
  if (error.name === "ZodError") return 400;
  if (typeof error.code === "string") {
    return codeStatuses[error.code] ?? 500;
  }
  return 500;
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
  // ctx.meta is serialized by the Moleculer transporter; BigInt is not JSON-safe.
  requestMeta.actionStartedAt = performance.now();

  const authorization = header(req, "authorization");
  if (authorization?.startsWith("Bearer ")) {
    requestMeta.accessToken = authorization.slice(7).trim();
  }
  const apiKey = header(req, "x-api-key");
  if (apiKey) {
    requestMeta.apiKey = apiKey;
    requestMeta.ipAddress = req.socket?.remoteAddress;
  }
  requestMeta.userAgent = header(req, "user-agent");
}

function onAfterCall(
  ctx: Context,
  _route: unknown,
  req: GatewayRequest,
  res: ServerResponse,
  data: unknown,
): unknown {
  const requestMeta = ctx.meta as Record<string, unknown>;
  const startedAt = requestMeta.actionStartedAt as number | undefined;
  if (startedAt !== undefined) {
    actionDurationSeconds.observe(
      { action: String(ctx.action?.name ?? "unknown") },
      (performance.now() - startedAt) / 1000,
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
  res.end(
    JSON.stringify(
      failure(errorCode(error), error.message ?? "Request failed", requestId, error.details),
    ),
  );
}

const routeHooks = { onBeforeCall, onAfterCall };

const apiRoutes = {
  path: "/api/v1",
  whitelist,
  autoAliases: false,
  aliases: {
    "POST /auth/register": "identity.register",
    "POST /auth/login": "identity.login",
    "POST /auth/refresh": "identity.refresh",
    "POST /auth/logout": "identity.logout",
    "POST /auth/verify-email": "identity.verifyEmail",
    "POST /auth/password-reset/request": "identity.requestPasswordReset",
    "POST /auth/password-reset/confirm": "identity.resetPassword",
    "POST /auth/mfa/enable": "identity.enableMfa",
    "POST /auth/mfa/verify": "identity.verifyMfa",
    "POST /auth/mfa/disable": "identity.disableMfa",
    "GET /auth/me": "identity.getProfile",
    "GET /users/:id": "identity.get",

    "POST /organizations": "organization.create",
    "GET /organizations": "organization.list",
    "GET /organizations/:id": "organization.get",
    "PATCH /organizations/:id": "organization.update",
    "POST /organizations/:organizationId/invitations": "organization.invite",
    "GET /organizations/:organizationId/invitations": "organization.listInvitations",
    "POST /invitations/accept": "organization.acceptInvitation",
    "DELETE /invitations/:id": "organization.revokeInvitation",
    "GET /organizations/:organizationId/members": "organization.listMembers",
    "PATCH /organizations/:organizationId/members/:userId": "organization.updateMemberRole",
    "DELETE /organizations/:organizationId/members/:userId": "organization.removeMember",

    "POST /payments": "payments.create",
    "GET /payments": "payments.list",
    "GET /payments/totals": "payments.totals",
    "GET /payments/:id": "payments.get",
    "GET /payments/:id/status": "payments.getStatus",
    "POST /payments/:paymentId/authorize": "payments.authorize",
    "POST /payments/:paymentId/capture": "payments.capture",
    "POST /payments/:paymentId/cancel": "payments.cancel",
    "POST /payments/:paymentId/refund": "payments.refund",

    "GET /transactions": "transactions.list",
    "GET /transactions/by-payment/:paymentId": "transactions.getByPayment",
    "GET /transactions/:id": "transactions.get",
    "POST /transactions/:transactionId/reverse": "transactions.reverse",

    "POST /ledger/accounts": "ledger.createAccount",
    "GET /ledger/accounts": "ledger.listAccounts",
    "GET /ledger/accounts/:id": "ledger.getAccount",
    "GET /ledger/entries": "ledger.listEntries",
    "GET /ledger/balances": "ledger.balances",
    "GET /ledger/reconcile/:transactionId": "ledger.reconcile",

    "POST /api-keys": "api-keys.create",
    "GET /api-keys": "api-keys.list",
    "GET /api-keys/:id": "api-keys.get",
    "DELETE /api-keys/:id": "api-keys.revoke",
    "POST /api-keys/:id/rotate": "api-keys.rotate",

    "GET /audit": "audit.list",
    "GET /audit/:id": "audit.get",

    "GET /integrations": "integrations.list",
    "POST /integrations": "integrations.create",
    "GET /integrations/:id": "integrations.get",
    "PUT /integrations/:id/credentials": "integrations.updateCredentials",
    "POST /integrations/:id/test": "integrations.testConnection",
    "POST /integrations/:id/sync": "integrations.sync",
    "DELETE /integrations/:id": "integrations.remove",

    "GET /webhooks/endpoints": "webhooks.listEndpoints",
    "POST /webhooks/endpoints": "webhooks.createEndpoint",
    "PATCH /webhooks/endpoints/:id": "webhooks.updateEndpoint",
    "DELETE /webhooks/endpoints/:id": "webhooks.deleteEndpoint",
    "POST /webhooks/endpoints/:id/test": "webhooks.testEndpoint",
    "GET /webhooks/deliveries": "webhooks.listDeliveries",
    "POST /webhooks/deliveries/:id/retry": "webhooks.retryDelivery",

    "GET /notifications": "notifications.list",
    "POST /notifications": "notifications.create",
    "GET /notifications/:id": "notifications.get",
    "POST /notifications/:id/read": "notifications.markRead",
    "POST /notifications/read-all": "notifications.markAllRead",
    "GET /notification-templates": "notifications.listTemplates",
    "PUT /notification-templates/:code": "notifications.upsertTemplate",

    "GET /billing/plans": "billing.listPlans",
    "GET /billing/plans/:code": "billing.getPlan",
    "POST /billing/subscribe": "billing.subscribe",
    "GET /billing/subscription": "billing.getSubscription",
    "PATCH /billing/subscription": "billing.changePlan",
    "POST /billing/cancel": "billing.cancelSubscription",
    "POST /billing/usage": "billing.recordUsage",
    "GET /billing/usage": "billing.getUsage",
    "GET /billing/invoices": "billing.listInvoices",
    "POST /billing/renew": "billing.renewDue",

    "GET /analytics/overview": "analytics.overview",
    "GET /analytics/timeseries": "analytics.timeseries",
    "GET /analytics/breakdown": "analytics.breakdown",
    "GET /analytics/snapshots": "analytics.listSnapshots",
    "POST /analytics/snapshots/refresh": "analytics.refreshSnapshot",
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
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Api-Key",
        "X-Request-Id",
        "X-Correlation-Id",
      ],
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
