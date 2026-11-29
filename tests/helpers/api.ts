import { randomUUID } from "node:crypto";
import { expect } from "vitest";

/**
 * Minimal envelope-aware HTTP client for FinFlow E2E tests.
 *
 * Business endpoints live under /api/v1 and require `Authorization: Bearer ...`.
 * Root endpoints (/health, /ready, /services, /metrics) are selected with
 * `root: true`. Only Node built-ins and Vitest are used here.
 */

export type ResponseMeta = { requestId: string; timestamp: string };

export type SuccessEnvelope<T> = {
  success: true;
  data: T;
  meta: ResponseMeta;
};

export type FailureEnvelope = {
  success: false;
  error: { code: string; message: string; details?: unknown };
  meta: ResponseMeta;
};

export type ApiResult<T> = {
  status: number;
  data: T;
  meta: ResponseMeta;
};

export type ListResult<T> = {
  items: T[];
  limit?: number;
  offset?: number;
  total?: number;
};

export type RequestOptions = {
  readonly headers?: Readonly<Record<string, string>>;
  readonly root?: boolean;
  /** Overrides the client's stored token for a single request. */
  readonly token?: string | null;
  readonly timeoutMs?: number;
};

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly envelope: FailureEnvelope | null;

  constructor(message: string, status: number, code: string, envelope: FailureEnvelope | null) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.envelope = envelope;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeBaseUrl(baseUrl: string): { apiUrl: string; rootUrl: string } {
  const url = new URL(baseUrl);
  const normalized = url.toString().replace(/\/$/, "");
  if (normalized.endsWith("/api/v1")) {
    return { apiUrl: normalized, rootUrl: normalized.slice(0, -"/api/v1".length) };
  }
  return { apiUrl: `${normalized}/api/v1`, rootUrl: normalized };
}

export class EnvelopeApiClient {
  readonly apiUrl: string;
  readonly rootUrl: string;
  private token: string | undefined;

  constructor(baseUrl: string, token?: string) {
    const urls = normalizeBaseUrl(baseUrl);
    this.apiUrl = urls.apiUrl;
    this.rootUrl = urls.rootUrl;
    this.token = token;
  }

  setToken(token: string | undefined): void {
    this.token = token;
  }

  getToken(): string | undefined {
    return this.token;
  }

  private buildHeaders(options: RequestOptions, hasBody: boolean): Record<string, string> {
    const token = options.token === null ? undefined : (options.token ?? this.token);
    return {
      accept: "application/json",
      ...(hasBody ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    };
  }

  async request<T>(
    method: string,
    path: string,
    body: unknown,
    options: RequestOptions = {},
  ): Promise<ApiResult<T>> {
    const base = options.root === true ? this.rootUrl : this.apiUrl;
    const response = await fetch(`${base}${path}`, {
      method,
      headers: this.buildHeaders(options, body !== undefined),
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }

    if (!isRecord(parsed) || typeof parsed.success !== "boolean") {
      throw new ApiRequestError(
        `Unexpected API response: ${text.slice(0, 200)}`,
        response.status,
        "INVALID_RESPONSE",
        null,
      );
    }

    const meta = isRecord(parsed.meta) ? parsed.meta : {};
    const requestId = typeof meta.requestId === "string" ? meta.requestId : "-";
    const timestamp =
      typeof meta.timestamp === "string" ? meta.timestamp : new Date().toISOString();

    if (!parsed.success || !response.ok) {
      const error = isRecord(parsed.error) ? parsed.error : {};
      const code = typeof error.code === "string" ? error.code : "HTTP_ERROR";
      const message = typeof error.message === "string" ? error.message : `HTTP ${response.status}`;
      const envelope: FailureEnvelope = {
        success: false,
        error: {
          code,
          message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
        meta: { requestId, timestamp },
      };
      throw new ApiRequestError(message, response.status, code, envelope);
    }

    return {
      status: response.status,
      data: parsed.data as T,
      meta: { requestId, timestamp },
    };
  }

  async requestText(
    path: string,
    options: RequestOptions = {},
  ): Promise<{ status: number; body: string }> {
    const base = options.root === true ? this.rootUrl : this.apiUrl;
    const response = await fetch(`${base}${path}`, {
      method: "GET",
      headers: this.buildHeaders(options, false),
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
    const body = await response.text();
    if (!response.ok) {
      throw new ApiRequestError(body.slice(0, 300), response.status, "HTTP_ERROR", null);
    }
    return { status: response.status, body };
  }

  get<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return this.request<T>("GET", path, undefined, options);
  }

  post<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return this.request<T>("POST", path, body, options);
  }
}

export type PollOptions = {
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
};

/** Polls a remote read until `predicate` accepts the value, or fails on timeout. */
export async function pollUntil<T>(
  label: string,
  load: () => Promise<T>,
  predicate: (value: T) => boolean,
  options: PollOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const intervalMs = options.intervalMs ?? 250;
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      last = await load();
      if (predicate(last)) return last;
    } catch (error) {
      lastError = error;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.min(intervalMs, remaining));
    });
  }

  const detail = lastError instanceof Error ? `: ${lastError.message}` : "";
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${label}${detail}; last value: ${JSON.stringify(last)}`,
  );
}

export function expectSuccess<T>(result: ApiResult<T>): T {
  expect(result.status).toBeGreaterThanOrEqual(200);
  expect(result.status).toBeLessThan(300);
  return result.data;
}

export async function expectFailure(
  request: Promise<unknown>,
  expected: { code?: string; status?: number },
): Promise<FailureEnvelope | null> {
  try {
    await request;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiRequestError);
    const apiError = error as ApiRequestError;
    if (expected.code !== undefined) expect(apiError.code).toBe(expected.code);
    if (expected.status !== undefined) expect(apiError.status).toBe(expected.status);
    return apiError.envelope;
  }
  throw new Error("Expected the request to fail, but it succeeded");
}

export function expectBalanced(
  reconcile: { debitMinor: string; creditMinor: string; balanced: boolean },
  amountMinor: string,
): void {
  expect(reconcile.debitMinor).toBe(amountMinor);
  expect(reconcile.creditMinor).toBe(amountMinor);
  expect(reconcile.balanced).toBe(true);
}

/** Unique-but-fixed per run: safe for parallel CI runs and repeatable within one test. */
export function uniqueRunId(): string {
  return `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

export function testEmail(runId: string, label: string): string {
  return `finflow-e2e-${label}-${runId}@example.test`;
}

export function testSlug(runId: string, label: string): string {
  return `e2e-${label}-${runId}`;
}

export function testIdempotencyKey(runId: string, label: string): string {
  return `e2e-${runId}-${label}`;
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}
