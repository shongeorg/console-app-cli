import { describe, expect, it } from "vitest";
import {
  EnvelopeApiClient,
  expectBalanced,
  expectFailure,
  expectSuccess,
  type ListResult,
  pollUntil,
  testEmail,
  testIdempotencyKey,
  testSlug,
  todayUtc,
  uniqueRunId,
} from "../helpers/api.js";

/**
 * Full-stack HTTP flow. Set FINFLOW_E2E_BASE_URL to enable (the default is a
 * skip so `corepack pnpm test` stays self-contained):
 *
 *   $env:FINFLOW_E2E_BASE_URL = "http://127.0.0.1:8080/api/v1"
 *   corepack pnpm test
 *
 * Assumes the Docker stack is already migrated and running. No cleanup is
 * performed; every run uses unique emails, slugs and idempotency keys.
 */

type UserView = { id: string; email: string; status: string };
type AuthResult = { user: UserView; accessToken: string; refreshToken?: string | undefined };
type OrganizationView = { id: string; ownerId: string; name: string; slug: string };
type LedgerAccountView = {
  id: string;
  organizationId: string;
  ownerId: string | null;
  type: string;
};
type LedgerEntryView = {
  id: number;
  transactionId: string;
  accountId: string;
  side: "debit" | "credit";
  amountMinor: string;
};
type BalanceView = { accountId: string; debit: string; credit: string; netMinor: string };
type ReconcileView = {
  transactionId: string;
  debitMinor: string;
  creditMinor: string;
  balanced: boolean;
};
type PaymentView = {
  id: string;
  organizationId: string;
  amountMinor: string;
  currency: string;
  status: string;
  idempotencyKey: string;
  replayed: boolean;
};
type TransactionView = {
  id: string;
  paymentId: string | null;
  organizationId: string;
  status: string;
  reversalOf?: string | null;
};
type OverviewView = {
  payments: number;
  transactions: number;
  ledgerEntries: number;
  organizations: number;
};
type TimeseriesView = {
  from: string;
  to: string;
  items: Array<{ date: string; payments: number; transactions: number; ledgerEntries: number }>;
};
type BreakdownView = {
  byCurrency: Array<{ currency: string; payments: number }>;
  byStatus: Array<{ status: string; total: number }>;
};
type HealthView = { status: string; service: string; nodeID: string };
type ReadyView = { ready: boolean; service: string; checks: Record<string, boolean> };
type ServicesView = { services: Array<{ name: string; version: string }>; nodeID: string };

const baseUrl = process.env.FINFLOW_E2E_BASE_URL;
const client = new EnvelopeApiClient(baseUrl ?? "http://127.0.0.1:8080/api/v1");

describe.skipIf(!process.env.FINFLOW_E2E_BASE_URL)("FinFlow HTTP E2E", () => {
  it("runs register, tenant, ledger, idempotent payment, analytics and reversal flows", async () => {
    const runId = uniqueRunId();
    const password = "E2E-test-password-123!";
    const amountMinor = "1250";

    // --- register / login / profile -------------------------------------
    const ownerEmail = testEmail(runId, "owner");
    const registered = expectSuccess(
      await client.post<AuthResult>("/auth/register", {
        email: ownerEmail,
        password,
        fullName: "E2E Owner",
      }),
    );
    expect(registered.user.email).toBe(ownerEmail);
    expect(registered.accessToken).toBeTypeOf("string");
    client.setToken(registered.accessToken);

    const loggedIn = expectSuccess(
      await client.post<AuthResult>("/auth/login", { email: ownerEmail, password }),
    );
    client.setToken(loggedIn.accessToken);
    const me = expectSuccess(await client.get<UserView>("/auth/me"));
    expect(me.id).toBe(registered.user.id);

    expect(loggedIn.refreshToken).toBeTypeOf("string");
    const refreshed = expectSuccess(
      await client.post<{ accessToken: string; refreshToken: string; expiresIn: number }>(
        "/auth/refresh",
        { refreshToken: loggedIn.refreshToken as string },
      ),
    );
    expect(refreshed.accessToken).toBeTypeOf("string");
    expect(refreshed.refreshToken).toBeTypeOf("string");
    client.setToken(refreshed.accessToken);
    const meAfterRefresh = expectSuccess(await client.get<UserView>("/auth/me"));
    expect(meAfterRefresh.id).toBe(me.id);

    // --- organization and ledger accounts -------------------------------
    const org = expectSuccess(
      await client.post<OrganizationView>("/organizations", {
        name: "E2E Organization",
        slug: testSlug(runId, "org"),
        ownerId: me.id,
      }),
    );
    expect(org.ownerId).toBe(me.id);
    expect(org.id).toBeTypeOf("string");

    const createAccount = async (name: string, type: string): Promise<LedgerAccountView> =>
      expectSuccess(
        await client.post<LedgerAccountView>("/ledger/accounts", {
          organizationId: org.id,
          ownerId: me.id,
          currency: "USD",
          type,
          name,
        }),
      );
    const source = await createAccount(`E2E source ${runId}`, "asset");
    const destination = await createAccount(`E2E destination ${runId}`, "expense");
    const accounts = expectSuccess(
      await client.get<ListResult<LedgerAccountView>>(`/ledger/accounts?organizationId=${org.id}`),
    );
    expect(accounts.items.map((account) => account.id)).toEqual(
      expect.arrayContaining([source.id, destination.id]),
    );

    const baseline = expectSuccess(
      await client.get<OverviewView>(`/analytics/overview?organizationId=${org.id}`),
    );

    // --- payment + idempotent replay -------------------------------------
    const idempotencyKey = testIdempotencyKey(runId, "idem-01");
    const paymentBody = {
      organizationId: org.id,
      sourceAccountId: source.id,
      destinationAccountId: destination.id,
      amountMinor,
      currency: "USD",
      description: "E2E idempotency check",
      idempotencyKey,
    };
    const payment = expectSuccess(await client.post<PaymentView>("/payments", paymentBody));
    expect(payment).toMatchObject({
      replayed: false,
      amountMinor,
      idempotencyKey,
      organizationId: org.id,
    });

    const replay = expectSuccess(await client.post<PaymentView>("/payments", paymentBody));
    expect(replay.id).toBe(payment.id);
    expect(replay.replayed).toBe(true);
    expect(replay.amountMinor).toBe(payment.amountMinor);

    const payments = expectSuccess(
      await client.get<ListResult<PaymentView>>(`/payments?organizationId=${org.id}`),
    );
    expect(payments.items.filter((row) => row.idempotencyKey === idempotencyKey)).toHaveLength(1);
    expect(expectSuccess(await client.get<PaymentView>(`/payments/${payment.id}`))).toMatchObject({
      id: payment.id,
    });

    // --- eventual transaction + balanced ledger entries ------------------
    const transaction = await pollUntil(
      `transaction for payment ${payment.id}`,
      async () =>
        expectSuccess(
          await client.get<ListResult<TransactionView>>(
            `/transactions?organizationId=${org.id}&limit=100`,
          ),
        ),
      (result) => result.items.some((row) => row.paymentId === payment.id),
    );
    const posted = transaction.items.find((row) => row.paymentId === payment.id);
    expect(posted).toBeDefined();
    const transactionId = posted?.id ?? "";

    const debitEntries = await pollUntil(
      `debit ledger entries for transaction ${transactionId}`,
      async () =>
        expectSuccess(
          await client.get<ListResult<LedgerEntryView>>(`/ledger/entries?accountId=${source.id}`),
        ),
      (result) =>
        result.items.some(
          (entry) => entry.transactionId === transactionId && entry.side === "debit",
        ),
    );
    expect(
      debitEntries.items.find(
        (entry) => entry.transactionId === transactionId && entry.side === "debit",
      )?.amountMinor,
    ).toBe(amountMinor);

    const creditEntries = await pollUntil(
      `credit ledger entries for transaction ${transactionId}`,
      async () =>
        expectSuccess(
          await client.get<ListResult<LedgerEntryView>>(
            `/ledger/entries?accountId=${destination.id}`,
          ),
        ),
      (result) =>
        result.items.some(
          (entry) => entry.transactionId === transactionId && entry.side === "credit",
        ),
    );
    expect(
      creditEntries.items.find(
        (entry) => entry.transactionId === transactionId && entry.side === "credit",
      )?.amountMinor,
    ).toBe(amountMinor);

    expectBalanced(
      expectSuccess(await client.get<ReconcileView>(`/ledger/reconcile/${transactionId}`)),
      amountMinor,
    );
    const balances = expectSuccess(
      await client.get<ListResult<BalanceView>>(`/ledger/balances?organizationId=${org.id}`),
    );
    expect(balances.items.find((row) => row.accountId === source.id)?.netMinor).toBe(amountMinor);
    expect(balances.items.find((row) => row.accountId === destination.id)?.netMinor).toBe(
      `-${amountMinor}`,
    );

    // --- analytics counts exactly once, despite the replay --------------
    const metrics = await pollUntil(
      "analytics counts for the replayed payment",
      async () =>
        expectSuccess(
          await client.get<OverviewView>(`/analytics/overview?organizationId=${org.id}`),
        ),
      (value) =>
        value.payments === baseline.payments + 1 &&
        value.transactions === baseline.transactions + 1 &&
        value.ledgerEntries === baseline.ledgerEntries + 2 &&
        value.organizations === baseline.organizations,
    );
    expect(metrics.payments).toBe(baseline.payments + 1);
    expect(metrics.transactions).toBe(baseline.transactions + 1);
    expect(metrics.ledgerEntries).toBe(baseline.ledgerEntries + 2);

    const today = todayUtc();
    const timeseries = expectSuccess(
      await client.get<TimeseriesView>(
        `/analytics/timeseries?organizationId=${org.id}&from=${today}&to=${today}`,
      ),
    );
    expect(timeseries.items.find((point) => point.date === today)?.payments).toBeGreaterThan(0);
    const breakdown = expectSuccess(
      await client.get<BreakdownView>(
        `/analytics/breakdown?organizationId=${org.id}&from=${today}&to=${today}`,
      ),
    );
    expect(breakdown.byCurrency.some((row) => row.currency === "USD")).toBe(true);

    // --- authorize -> capture -> refund ----------------------------------
    const authorized = expectSuccess(
      await client.post<PaymentView>(`/payments/${payment.id}/authorize`, {}),
    );
    expect(authorized.status).toBe("authorized");
    const captured = expectSuccess(
      await client.post<PaymentView>(`/payments/${payment.id}/capture`, {}),
    );
    expect(captured.status).toBe("completed");
    const refunded = expectSuccess(
      await client.post<PaymentView>(`/payments/${payment.id}/refund`, {
        reason: "E2E refund verification",
      }),
    );
    expect(refunded.status).toBe("refunded");
    expect(refunded.id).toBe(payment.id);

    // --- explicit transaction reversal on a separate payment -------------
    // The refund above emits an internal reversal for `transactionId`; use a
    // second payment so the HTTP reverse endpoint has a posted transaction.
    const secondPayment = expectSuccess(
      await client.post<PaymentView>("/payments", {
        ...paymentBody,
        idempotencyKey: testIdempotencyKey(runId, "idem-02"),
        description: "E2E reversal check",
      }),
    );
    const secondTransaction = await pollUntil(
      `transaction for payment ${secondPayment.id}`,
      async () =>
        expectSuccess(
          await client.get<ListResult<TransactionView>>(
            `/transactions?organizationId=${org.id}&limit=100`,
          ),
        ),
      (result) => result.items.some((row) => row.paymentId === secondPayment.id),
    );
    const secondId = secondTransaction.items.find((row) => row.paymentId === secondPayment.id)?.id;
    expect(secondId).toBeTypeOf("string");

    // Do not reverse until the original posting is visible; this mirrors a user
    // reversing a transaction only after its ledger entries have appeared.
    await pollUntil(
      `balanced ledger entries for transaction ${secondId}`,
      async () => expectSuccess(await client.get<ReconcileView>(`/ledger/reconcile/${secondId}`)),
      (value) => value.balanced === true && value.debitMinor === amountMinor,
    );

    const reversal = expectSuccess(
      await client.post<TransactionView>(`/transactions/${secondId}/reverse`, {
        reason: "E2E manual reversal",
      }),
    );
    expect(reversal).toMatchObject({ reversalOf: secondId, status: "reversing" });
    const reversals = await pollUntil(
      `posted reversal for transaction ${secondId}`,
      async () =>
        expectSuccess(
          await client.get<ListResult<TransactionView>>(
            `/transactions?organizationId=${org.id}&limit=100`,
          ),
        ),
      (result) => result.items.some((row) => row.reversalOf === secondId && row.id === reversal.id),
    );
    expect(reversals.items.filter((row) => row.reversalOf === secondId)).toHaveLength(1);
    // Ledger entries are posted asynchronously from transaction.reversed.
    const reversalReconcile = await pollUntil(
      `balanced ledger entries for reversal ${reversal.id}`,
      async () =>
        expectSuccess(await client.get<ReconcileView>(`/ledger/reconcile/${reversal.id}`)),
      (value) => value.balanced === true && value.debitMinor === amountMinor,
    );
    expectBalanced(reversalReconcile, amountMinor);

    // --- cross-tenant isolation ------------------------------------------
    const otherClient = new EnvelopeApiClient(baseUrl ?? "http://127.0.0.1:8080/api/v1");
    const otherEmail = testEmail(runId, "other");
    const other = expectSuccess(
      await otherClient.post<AuthResult>("/auth/register", {
        email: otherEmail,
        password,
        fullName: "E2E Other Tenant",
      }),
    );
    otherClient.setToken(other.accessToken);
    const otherOrg = expectSuccess(
      await otherClient.post<OrganizationView>("/organizations", {
        name: "E2E Other Organization",
        slug: testSlug(runId, "other"),
        ownerId: other.user.id,
      }),
    );
    expect(otherOrg.id).not.toBe(org.id);

    await expectFailure(otherClient.get<OrganizationView>(`/organizations/${org.id}`), {
      code: "FORBIDDEN",
      status: 403,
    });
    await expectFailure(
      otherClient.get<ListResult<PaymentView>>(`/payments?organizationId=${org.id}`),
      { code: "FORBIDDEN", status: 403 },
    );
    await expectFailure(
      otherClient.get<ListResult<LedgerAccountView>>(`/ledger/accounts?organizationId=${org.id}`),
      { code: "FORBIDDEN", status: 403 },
    );
    await expectFailure(
      otherClient.get<OverviewView>(`/analytics/overview?organizationId=${org.id}`),
      { code: "FORBIDDEN", status: 403 },
    );
    await expectFailure(
      otherClient.get<{ id: string }>(`/billing/subscription?organizationId=${org.id}`),
      { code: "FORBIDDEN", status: 403 },
    );
  }, 60_000);

  it("exposes the unauthenticated root endpoints", async () => {
    const rootClient = new EnvelopeApiClient(baseUrl ?? "http://127.0.0.1:8080/api/v1");

    const health = expectSuccess(await rootClient.get<HealthView>("/health", { root: true }));
    expect(health).toMatchObject({ status: "ok", service: "api-gateway" });

    const ready = expectSuccess(await rootClient.get<ReadyView>("/ready", { root: true }));
    expect(ready.ready).toBe(true);
    expect(ready.service).toBe("api-gateway");

    const services = expectSuccess(await rootClient.get<ServicesView>("/services", { root: true }));
    expect(services.nodeID).toBeTypeOf("string");
    expect(services.services.map((service) => service.name)).toContain("api-gateway");

    const metrics = await rootClient.requestText("/metrics", { root: true });
    expect(metrics.status).toBe(200);
    expect(metrics.body).toContain("finflow_http_requests_total");
  });
});
