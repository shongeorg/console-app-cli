import { describe, expect, it } from "vitest";
import {
  EnvelopeApiClient,
  expectFailure,
  expectSuccess,
  testEmail,
  testIdempotencyKey,
  testSlug,
  uniqueRunId,
} from "../helpers/api.js";

type AuthResult = { user: { id: string }; accessToken: string };
type OrganizationView = { id: string };
type AccountView = { id: string };
type UsageView = {
  items: Array<{ metric: string; quantity: number; limit: number | null }>;
};

const baseUrl = process.env.FINFLOW_E2E_BASE_URL;
const client = new EnvelopeApiClient(baseUrl ?? "http://127.0.0.1:8080/api/v1");

describe.skipIf(!process.env.FINFLOW_E2E_BASE_URL)("usage quota E2E", () => {
  it("enforces the server-side plan limit and returns QUOTA_EXCEEDED", async () => {
    const runId = uniqueRunId();
    const registered = expectSuccess(
      await client.post<AuthResult>("/auth/register", {
        email: testEmail(runId, "quota"),
        password: "E2E-test-password-123!",
        fullName: "E2E Quota Owner",
      }),
    );
    client.setToken(registered.accessToken);

    const org = expectSuccess(
      await client.post<OrganizationView>("/organizations", {
        name: "E2E Quota Org",
        slug: testSlug(runId, "quota"),
        ownerId: registered.user.id,
      }),
    );
    const createAccount = async (type: string): Promise<AccountView> =>
      expectSuccess(
        await client.post<AccountView>("/ledger/accounts", {
          organizationId: org.id,
          ownerId: registered.user.id,
          currency: "USD",
          type,
          name: `Quota ${type} ${runId}`,
        }),
      );
    const source = await createAccount("asset");
    const destination = await createAccount("expense");

    expectSuccess(
      await client.post("/billing/subscribe", {
        organizationId: org.id,
        planCode: "free",
      }),
    );

    // Free plan allows 50 payments per period. Durable usage is recorded via
    // the same public path a server-side producer would use; no client counters.
    expectSuccess(
      await client.post("/billing/usage", {
        organizationId: org.id,
        metric: "payments",
        quantity: 50,
        idempotencyKey: testIdempotencyKey(runId, "quota"),
      }),
    );

    const usage = expectSuccess(
      await client.get<UsageView>(`/billing/usage?organizationId=${org.id}&metric=payments`),
    );
    expect(usage.items).toMatchObject([{ metric: "payments", quantity: 50, limit: 50 }]);

    const failure = await expectFailure(
      client.post("/payments", {
        organizationId: org.id,
        sourceAccountId: source.id,
        destinationAccountId: destination.id,
        amountMinor: "100",
        currency: "USD",
        idempotencyKey: testIdempotencyKey(runId, "quota-payment"),
      }),
      { code: "QUOTA_EXCEEDED", status: 429 },
    );
    expect(failure?.error.message).toContain("Payment quota exceeded");
  });
});
