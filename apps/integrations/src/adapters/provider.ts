import { AppError, hashSecret, verifyWebhookSignature } from "@finflow/shared";

export type ProviderMode = "sandbox" | "live";

export type ProviderCredentials = Record<string, unknown>;

export type CreatePaymentInput = {
  organizationId: string;
  amountMinor: string;
  currency: string;
  idempotencyKey: string;
  description?: string;
};

export type GetPaymentInput = {
  paymentId: string;
};

export type RefundPaymentInput = {
  paymentId: string;
  amountMinor?: string;
  reason?: string;
};

export type VerifyWebhookInput = {
  payload: string;
  signature: string;
};

export type ProviderPayment = {
  id: string;
  status: "sandbox_simulated";
  amountMinor: string;
  currency: string;
  mode: ProviderMode;
  simulated: true;
  createdAt: string;
};

export type ProviderRefund = {
  id: string;
  paymentId: string;
  status: "sandbox_simulated";
  amountMinor: string;
  mode: ProviderMode;
  simulated: true;
};

export type WebhookVerificationResult = {
  valid: boolean;
  mode: ProviderMode;
  detail: string;
  eventType?: string;
  eventId?: string;
};

export type ProviderHealth = {
  ok: boolean;
  mode: ProviderMode;
  detail: string;
  realMoneyMovement: boolean;
};

export interface PaymentProvider {
  readonly id: string;
  readonly label: string;
  readonly mode: ProviderMode;
  createPayment(
    input: CreatePaymentInput,
    credentials: ProviderCredentials,
  ): Promise<ProviderPayment>;
  getPayment(input: GetPaymentInput, credentials: ProviderCredentials): Promise<ProviderPayment>;
  refundPayment(
    input: RefundPaymentInput,
    credentials: ProviderCredentials,
  ): Promise<ProviderRefund>;
  verifyWebhook(
    input: VerifyWebhookInput,
    credentials: ProviderCredentials,
  ): Promise<WebhookVerificationResult>;
  checkHealth(credentials: ProviderCredentials): Promise<ProviderHealth>;
}

export type ProviderDescriptor = {
  id: string;
  label: string;
  mode: ProviderMode;
  realMoneyMovement: boolean;
  note: string;
};

/**
 * Deliberately local, in-memory sandbox adapter. It never contacts a payment
 * network and never moves money; returned references are simulated only.
 */
export class MockProvider implements PaymentProvider {
  readonly id = "mock";
  readonly label = "Mock payment provider (local sandbox)";
  readonly mode = "sandbox" as const;

  private readonly payments = new Map<string, ProviderPayment>();
  private readonly refunds = new Map<string, ProviderRefund>();

  private reference(input: { organizationId: string; idempotencyKey: string }): string {
    const digest = hashSecret(`${this.id}:${input.organizationId}:${input.idempotencyKey}`).slice(
      0,
      24,
    );
    return `mockpay_${digest}`;
  }

  async createPayment(
    input: CreatePaymentInput,
    _credentials: ProviderCredentials,
  ): Promise<ProviderPayment> {
    const id = this.reference(input);
    const existing = this.payments.get(id);
    if (existing) return existing;

    const payment: ProviderPayment = {
      id,
      status: "sandbox_simulated",
      amountMinor: input.amountMinor,
      currency: input.currency,
      mode: "sandbox",
      simulated: true,
      createdAt: new Date().toISOString(),
    };
    this.payments.set(id, payment);
    return payment;
  }

  async getPayment(
    input: GetPaymentInput,
    _credentials: ProviderCredentials,
  ): Promise<ProviderPayment> {
    const payment = this.payments.get(input.paymentId);
    if (!payment) {
      throw new AppError(
        "NOT_FOUND",
        "Mock payment reference not found (sandbox; no real payment exists)",
        404,
      );
    }
    return payment;
  }

  async refundPayment(
    input: RefundPaymentInput,
    _credentials: ProviderCredentials,
  ): Promise<ProviderRefund> {
    const payment = this.payments.get(input.paymentId);
    if (!payment) {
      throw new AppError(
        "NOT_FOUND",
        "Mock payment reference not found (sandbox; nothing to refund)",
        404,
      );
    }

    const id = `mockrefund_${hashSecret(`${input.paymentId}:${input.amountMinor ?? "full"}`).slice(0, 24)}`;
    const existing = this.refunds.get(id);
    if (existing) return existing;

    const refund: ProviderRefund = {
      id,
      paymentId: input.paymentId,
      status: "sandbox_simulated",
      amountMinor: input.amountMinor ?? payment.amountMinor,
      mode: "sandbox",
      simulated: true,
    };
    this.refunds.set(id, refund);
    return refund;
  }

  async verifyWebhook(
    input: VerifyWebhookInput,
    credentials: ProviderCredentials,
  ): Promise<WebhookVerificationResult> {
    const secret = credentials.webhookSecret;
    if (typeof secret !== "string" || secret.length === 0) {
      return {
        valid: false,
        mode: "sandbox",
        detail: "No webhookSecret configured in the sandbox adapter credentials",
      };
    }
    if (!verifyWebhookSignature(secret, input.payload, input.signature)) {
      return {
        valid: false,
        mode: "sandbox",
        detail: "Signature did not match the sandbox secret",
      };
    }

    let eventType: string | undefined;
    let eventId: string | undefined;
    try {
      const parsed: unknown = JSON.parse(input.payload);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const body = parsed as Record<string, unknown>;
        if (typeof body.type === "string") eventType = body.type;
        if (typeof body.id === "string") eventId = body.id;
      }
    } catch {
      return { valid: false, mode: "sandbox", detail: "Signed payload was not JSON" };
    }

    return {
      valid: true,
      mode: "sandbox",
      detail: "Signature verified locally by the sandbox adapter; no provider was contacted",
      ...(eventType ? { eventType } : {}),
      ...(eventId ? { eventId } : {}),
    };
  }

  async checkHealth(_credentials: ProviderCredentials): Promise<ProviderHealth> {
    return {
      ok: true,
      mode: "sandbox",
      detail: "Local mock adapter is available; no network call and no real money movement",
      realMoneyMovement: false,
    };
  }
}

class ProviderRegistry {
  private readonly providers = new Map<string, PaymentProvider>();

  register(provider: PaymentProvider): void {
    this.providers.set(provider.id, provider);
  }

  get(id: string): PaymentProvider {
    const provider = this.providers.get(id);
    if (!provider) {
      throw new AppError("VALIDATION_ERROR", `Unsupported payment provider: ${id}`, 400);
    }
    return provider;
  }

  find(id: string): PaymentProvider | undefined {
    return this.providers.get(id);
  }

  list(): ProviderDescriptor[] {
    return [...this.providers.values()].map((provider) => ({
      id: provider.id,
      label: provider.label,
      mode: provider.mode,
      realMoneyMovement: provider.mode === "live",
      note:
        provider.mode === "sandbox"
          ? "Sandbox adapter: simulated data only, no real payments or money movement"
          : "Live adapter",
    }));
  }
}

export const providerRegistry = new ProviderRegistry();
providerRegistry.register(new MockProvider());
