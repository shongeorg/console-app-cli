import { readFileSync, writeFileSync } from "node:fs";
import { assertLocalUrl, env } from "@finflow/config";
import type { ApiEnvelope } from "@finflow/contracts";

export type UserView = {
  id: string;
  email: string;
  fullName: string | null;
  status: string;
  createdAt: string;
};

export type AuthResult = {
  user: UserView;
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
};

export type OrganizationView = {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
};

export type PaymentView = {
  id: string;
  organizationId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amountMinor: string;
  currency: string;
  description: string | null;
  status: string;
  idempotencyKey: string;
  correlationId: string;
  replayed: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TransactionView = {
  id: string;
  paymentId: string | null;
  organizationId: string;
  amountMinor: string;
  currency: string;
  status: string;
  correlationId: string;
  createdAt: string;
  updatedAt: string;
};

export type LedgerAccountView = {
  id: string;
  organizationId: string;
  ownerId: string | null;
  type: string;
  currency: string;
  name: string;
  status: string;
  createdAt: string;
};

export type LedgerEntryView = {
  id: number;
  transactionId: string;
  accountId: string;
  side: "debit" | "credit";
  amountMinor: string;
  currency: string;
  createdAt: string;
};

export type RequestOptions = {
  body?: unknown;
  headers?: Readonly<Record<string, string>>;
  root?: boolean;
};

export type ApiResult<T> = {
  status: number;
  data: T;
  meta: { requestId: string; timestamp: string };
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly responseBody: unknown;

  constructor(message: string, status: number, code: string, responseBody: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.responseBody = responseBody;
  }
}

export class FinFlowApiClient {
  readonly apiUrl: string;
  readonly rootUrl: string;
  private accessToken: string | undefined;
  private readonly sessionFile: string;

  constructor(baseUrl: string = env.FINFLOW_CLI_API_URL) {
    this.sessionFile = process.env.FINFLOW_CLI_SESSION_FILE ?? ".finflow-cli-session.json";
    const url = assertLocalUrl(baseUrl, "FINFLOW_CLI_API_URL");
    const normalized = url.toString().replace(/\/$/, "");
    if (normalized.endsWith("/api/v1")) {
      this.apiUrl = normalized;
      this.rootUrl = normalized.slice(0, -"/api/v1".length);
    } else {
      this.rootUrl = normalized;
      this.apiUrl = `${normalized}/api/v1`;
    }
    this.accessToken = process.env.FINFLOW_CLI_TOKEN;
    if (!this.accessToken) {
      try {
        const stored = JSON.parse(readFileSync(this.sessionFile, "utf8")) as {
          accessToken?: string;
        };
        this.accessToken = stored.accessToken;
      } catch {
        this.accessToken = undefined;
      }
    }
  }

  setToken(token: string): void {
    this.accessToken = token;
    try {
      writeFileSync(this.sessionFile, JSON.stringify({ accessToken: token }), { mode: 0o600 });
    } catch {
      // Session persistence is best-effort; the in-memory token still works.
    }
  }

  clearToken(): void {
    this.accessToken = undefined;
    try {
      writeFileSync(this.sessionFile, JSON.stringify({}), { mode: 0o600 });
    } catch {
      // Ignore filesystem errors.
    }
  }

  async request<T>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<ApiResult<T>> {
    const base = options.root ? this.rootUrl : this.apiUrl;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
      ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
      ...(options.headers ?? {}),
    };

    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      signal: AbortSignal.timeout(15_000),
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });

    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }

    if (typeof body === "string") {
      if (!response.ok) throw new ApiError(text.slice(0, 300), response.status, "HTTP_ERROR", body);
      return {
        status: response.status,
        data: body as T,
        meta: { requestId: "-", timestamp: new Date().toISOString() },
      };
    }

    const envelope = body as ApiEnvelope<T> | null;
    if (!envelope || typeof envelope !== "object" || !("success" in envelope)) {
      throw new ApiError(
        `Unexpected API response: ${text.slice(0, 200)}`,
        response.status,
        "INVALID_RESPONSE",
        body,
      );
    }
    if (!envelope.success || !response.ok) {
      const detail = envelope.success ? "Request failed" : envelope.error.message;
      const code = envelope.success ? "HTTP_ERROR" : envelope.error.code;
      throw new ApiError(detail, response.status, code, body);
    }

    return { status: response.status, data: envelope.data, meta: envelope.meta };
  }

  get<T>(
    path: string,
    headers?: Readonly<Record<string, string>>,
    root = false,
  ): Promise<ApiResult<T>> {
    return this.request<T>("GET", path, { root, ...(headers ? { headers } : {}) });
  }

  post<T>(
    path: string,
    body: unknown,
    headers?: Readonly<Record<string, string>>,
    root = false,
  ): Promise<ApiResult<T>> {
    return this.request<T>("POST", path, {
      body,
      root,
      ...(headers ? { headers } : {}),
    });
  }
}
