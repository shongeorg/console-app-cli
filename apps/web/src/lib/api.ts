import type { ApiMeta, AuthTokens } from "../types";
import { session } from "./session";

const API_BASE = "/api/v1";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;

  constructor(message: string, status: number, code: string, requestId: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export type ApiResult<T> = {
  data: T;
  meta: ApiMeta;
};

export type Query = Record<string, string | number | undefined>;

type Envelope<T> =
  | { success: true; data: T; meta: ApiMeta }
  | {
      success: false;
      error: { code: string; message: string };
      meta: ApiMeta;
    };

type RequestOptions = {
  query?: Query;
  root?: boolean;
  auth?: boolean;
};

function buildPath(path: string, query?: Query): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

function isEnvelope(value: unknown): value is Envelope<unknown> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { success?: unknown; meta?: unknown };
  return (
    (candidate.success === true || candidate.success === false) &&
    typeof candidate.meta === "object" &&
    candidate.meta !== null
  );
}

function readEnvelope(response: Response): Promise<Envelope<unknown>> {
  return response.text().then((text) => {
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!isEnvelope(payload)) {
      throw new ApiError(
        `Сервер повернув неочікувану відповідь (HTTP ${response.status}).`,
        response.status,
        "INVALID_RESPONSE",
      );
    }
    return payload;
  });
}

function requestIdOf(envelope: Envelope<unknown>): string | null {
  const value = envelope.meta.requestId;
  return typeof value === "string" ? value : null;
}

function isAuthEndpoint(path: string): boolean {
  return (
    path === "/auth/login" ||
    path === "/auth/register" ||
    path === "/auth/refresh" ||
    path === "/auth/logout"
  );
}

let refreshInFlight: Promise<string | null> | null = null;

/** Single-flight refresh so parallel 401s share one token rotation. */
async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  const refreshToken = session.refreshToken.value;
  if (!refreshToken) return null;

  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ refreshToken }),
        signal: AbortSignal.timeout(15_000),
      });

      const envelope = await readEnvelope(response);
      if (!response.ok || envelope.success !== true) {
        session.signOut();
        return null;
      }

      const tokens = envelope.data as AuthTokens;
      if (typeof tokens?.accessToken !== "string" || typeof tokens?.refreshToken !== "string") {
        session.signOut();
        return null;
      }

      session.applyTokens(tokens);
      return tokens.accessToken;
    } catch {
      session.signOut();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function request<T>(
  method: "GET" | "POST",
  path: string,
  body: unknown = undefined,
  options: RequestOptions = {},
  retried = false,
): Promise<ApiResult<T>> {
  const base = options.root ? "" : API_BASE;
  const url = `${base}${buildPath(path, options.query)}`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";

  const token = session.token.value;
  if (options.auth !== false && token) headers.authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    throw new ApiError(
      timedOut
        ? "Сервер не відповів вчасно. Спробуйте ще раз."
        : "Не вдалося з’єднатися з API. Перевірте, чи запущено локальний сервер.",
      0,
      timedOut ? "TIMEOUT" : "NETWORK_ERROR",
    );
  }

  const envelope = await readEnvelope(response);
  const requestId = requestIdOf(envelope);

  if (envelope.success === false) {
    const code = envelope.error.code || "UNKNOWN_ERROR";
    const canRefresh =
      !retried &&
      options.auth !== false &&
      !isAuthEndpoint(path) &&
      response.status === 401 &&
      code === "UNAUTHORIZED";

    if (canRefresh) {
      const nextToken = await refreshAccessToken();
      if (nextToken) return request<T>(method, path, body, options, true);
    }

    throw new ApiError(
      envelope.error.message || "Запит не виконано.",
      response.status,
      code,
      requestId,
    );
  }

  if (!response.ok) {
    throw new ApiError(
      `Запит не виконано (HTTP ${response.status}).`,
      response.status,
      "HTTP_ERROR",
      requestId,
    );
  }

  return { data: envelope.data as T, meta: envelope.meta };
}

export const api = {
  get<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return request<T>("GET", path, undefined, options);
  },
  post<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<ApiResult<T>> {
    return request<T>("POST", path, body, options);
  },
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const suffix = error.requestId ? ` (запит ${error.requestId})` : "";
    return `${error.message}${suffix}`;
  }
  if (error instanceof Error) return error.message;
  return "Сталася невідома помилка.";
}
