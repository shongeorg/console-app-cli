import { CURRENCY, type CallInput, type Variant, type VariantResult } from "../common";

type TransferResponse = {
  state?: unknown;
  failureReason?: unknown;
};

/**
 * Drives the real HTTP API. Latency is end-to-end request time (Nginx + API +
 * Postgres); `transactionMs` is intentionally zero because a client cannot
 * observe the server-side database transaction duration.
 */
export class HttpVariant implements Variant {
  readonly id = "http" as const;
  private readonly url: string;
  private readonly amountMinor: string;

  constructor(amountMinor: bigint) {
    const base = (process.env.LAB_BENCH_API_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
    this.url = `${base}/transfers`;
    this.amountMinor = amountMinor.toString();
  }

  async run(input: CallInput): Promise<VariantResult> {
    const started = performance.now();
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": input.idempotencyKey,
        "x-correlation-id": input.correlationId,
      },
      body: JSON.stringify({
        sourceWalletId: input.sourceWalletId,
        destinationWalletId: input.destinationWalletId,
        amountMinor: this.amountMinor,
        currency: CURRENCY,
        correlationId: input.correlationId,
      }),
    });
    const text = await response.text();
    const roundTripMs = performance.now() - started;

    if (!response.ok) {
      throw new Error(`transfer HTTP ${response.status}: ${text.slice(0, 200)}`);
    }

    let body: TransferResponse;
    try {
      body = JSON.parse(text) as TransferResponse;
    } catch {
      throw new Error(`transfer response was not JSON: ${text.slice(0, 200)}`);
    }
    if (body.state !== "posted" && body.state !== "failed") {
      throw new Error(`unexpected transfer state: ${String(body.state)}`);
    }

    return {
      acquireMs: 0,
      roundTripMs,
      transactionMs: 0,
      state: body.state,
    };
  }

  async close(): Promise<void> {
    // Fetch connections are owned by the Bun runtime and are process-scoped.
  }
}
