import type { ApiMeta } from "../types";
import { getToken } from "./storage";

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

async function request<T>(
  method: "GET" | "POST",
  path: string,
  body: unknown = undefined,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  const base = options.root ? "" : API_BASE;
  const url = `${base}${buildPath(path, options.query)}`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";

  const token = getToken();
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

  const text = await response.text();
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

  const requestId = typeof payload.meta.requestId === "string" ? payload.meta.requestId : null;

  if (payload.success === false) {
    throw new ApiError(
      payload.error.message || "Запит не виконано.",
      response.status,
      payload.error.code || "UNKNOWN_ERROR",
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

  return { data: payload.data as T, meta: payload.meta };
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
