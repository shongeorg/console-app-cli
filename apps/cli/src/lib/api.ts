import { assertLocalUrl, env } from "@lab/config";

export type AccountView = {
  id: string;
  customerId: string;
  currency: string;
  status: string;
  createdAt: string;
};

export type WalletView = {
  id: string;
  accountId: string;
  currency: string;
  balanceMinor: string;
  version: number;
};

export type TransferView = {
  id: string;
  idempotencyKey: string;
  sourceWalletId: string;
  destinationWalletId: string;
  amountMinor: string;
  currency: string;
  state: "pending" | "posted" | "failed";
  correlationId: string;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  postedAt: string | null;
};

export type EntryView = {
  id: string;
  transferId: string;
  walletId: string;
  side: "debit" | "credit";
  amountMinor: string;
  currency: string;
};

export type PostingView = {
  transferId: string;
  amountMinor: string;
  currency: string;
  debitEntryId: string;
  creditEntryId: string;
  entries: EntryView[];
};

export type RequestOptions = {
  body?: unknown;
  headers?: Readonly<Record<string, string>>;
};

export type ApiResponse<T> = {
  status: number;
  body: T;
};

export class ApiError extends Error {
  readonly status: number;
  readonly responseBody: unknown;

  constructor(message: string, status: number, responseBody: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.responseBody = responseBody;
  }
}

export class LabApiClient {
  readonly baseUrl: string;

  constructor(baseUrl: string = env.LAB_API_URL) {
    const url = assertLocalUrl(baseUrl, "LAB_API_URL");
    this.baseUrl = url.toString().replace(/\/$/, "");
  }

  async request<T>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/plain",
      ...(options.headers ?? {}),
    };
    const response = await fetch(`${this.baseUrl}${path}`, {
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
    if (!response.ok) {
      const detail =
        body && typeof body === "object" && "error" in body
          ? JSON.stringify((body as { error: unknown }).error)
          : text.slice(0, 300);
      throw new ApiError(
        `${method} ${path} failed with ${response.status}${detail ? `: ${detail}` : ""}`,
        response.status,
        body,
      );
    }
    return { status: response.status, body: body as T };
  }

  get<T>(path: string, headers?: Readonly<Record<string, string>>): Promise<ApiResponse<T>> {
    return this.request<T>("GET", path, headers ? { headers } : {});
  }

  post<T>(
    path: string,
    body: unknown,
    headers?: Readonly<Record<string, string>>,
  ): Promise<ApiResponse<T>> {
    return this.request<T>("POST", path, { body, ...(headers ? { headers } : {}) });
  }
}
