import { describe, expect, it, vi } from "vitest";

// `packages/shared` re-exports auth.ts, which imports the database client.
// Stub the workspace module so importing shared helpers never opens a pool.
vi.mock("@finflow/database", () => ({
  db: {},
  pool: {},
  users: {},
  organizationMembers: {},
}));

import {
  AppError,
  assertInternalCall,
  conflict,
  createHealthActions,
  hasRole,
  notFound,
  recordAudit,
  tenantRoles,
} from "@finflow/shared";

type ActionFn = (this: unknown) => Promise<Record<string, unknown>>;

describe("shared role hierarchy", () => {
  it("orders roles from viewer through owner", () => {
    expect(tenantRoles).toEqual([
      "viewer",
      "developer",
      "accountant",
      "finance_manager",
      "admin",
      "owner",
    ]);
  });

  it("treats higher roles as satisfying lower requirements", () => {
    expect(hasRole(["viewer"], "viewer")).toBe(true);
    expect(hasRole(["viewer"], "finance_manager")).toBe(false);
    expect(hasRole(["finance_manager"], "accountant")).toBe(true);
    expect(hasRole(["finance_manager"], "admin")).toBe(false);
    expect(hasRole(["admin"], "finance_manager")).toBe(true);
    expect(hasRole(["owner"], "admin")).toBe(true);
    expect(hasRole(["viewer", "owner"], "admin")).toBe(true);
    expect(hasRole([], "viewer")).toBe(false);
  });
});

describe("shared error and audit helpers", () => {
  it("builds AppError instances with stable codes and statuses", () => {
    const error = new AppError("CONFLICT", "Already exists", 409, { id: "x" });
    expect(error).toMatchObject({ name: "AppError", code: "CONFLICT", status: 409 });
    expect(error.details).toEqual({ id: "x" });
    expect(notFound("Payment")).toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(conflict("Duplicate")).toMatchObject({ code: "CONFLICT", status: 409 });
  });

  it("rejects calls that are not marked internal", () => {
    expect(() => assertInternalCall({ meta: {} } as never)).toThrow(/Internal action/);
    expect(() => assertInternalCall({ meta: { internal: true } } as never)).not.toThrow();
  });

  it("emits audit events through an internal action call", async () => {
    const call = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      meta: { requestId: "req-1", traceId: "trace-1", authorization: { user: { id: "user-1" } } },
      call,
    };

    await recordAudit(ctx as never, {
      action: "payment.created",
      targetType: "payment",
      targetId: "payment-1",
      organizationId: "org-1",
      metadata: { amountMinor: "1250" },
    });

    expect(call).toHaveBeenCalledWith(
      "audit.append",
      {
        tenantId: "org-1",
        actorId: "user-1",
        action: "payment.created",
        targetType: "payment",
        targetId: "payment-1",
        metadata: { amountMinor: "1250" },
        traceId: "trace-1",
        requestId: "req-1",
      },
      { meta: { internal: true } },
    );
  });
});

describe("createHealthActions", () => {
  it("reports liveness without external dependencies", async () => {
    const actions = createHealthActions("probe");
    const service = { broker: { nodeID: "probe-node" } };
    const health = await (actions.health as ActionFn).call(service);

    expect(health).toMatchObject({ status: "ok", service: "probe", nodeID: "probe-node" });
    expect(Number.isNaN(Date.parse(String(health.timestamp)))).toBe(false);
  });

  it("folds dependency failures and readiness checks into /ready", async () => {
    const ready = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const actions = createHealthActions("probe", {
      dependencies: ["database", "kafka"],
      readiness: ready,
    });
    const service = {
      broker: {
        nodeID: "probe-node",
        call: vi.fn().mockImplementation(async (action: string) => {
          if (action === "database.health") return { status: "ok" };
          throw new Error("kafka down");
        }),
      },
    };

    const first = await (actions.ready as ActionFn).call(service);
    expect(first).toMatchObject({ ready: false, service: "probe" });
    expect(first.checks).toEqual({ database: true, kafka: false });

    const second = await (actions.ready as ActionFn).call(service);
    expect(second).toMatchObject({ ready: false });
    expect(ready).toHaveBeenCalledTimes(2);
  });
});
