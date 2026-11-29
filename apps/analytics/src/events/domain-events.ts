import type { Service } from "moleculer";
import { invalidateCache } from "../lib/cache.js";

type DomainEvent = { organizationId?: unknown };

function markDirty(this: Service, payload: DomainEvent): void {
  const organizationId =
    typeof payload?.organizationId === "string" ? payload.organizationId : undefined;
  this.logger.debug({ organizationId }, "Invalidating analytics cache after domain event");
  invalidateCache();
}

/** Snapshots and short-lived read caches are derived data; PostgreSQL stays authoritative. */
export const analyticsEvents = {
  "payment.created": markDirty,
  "transaction.created": markDirty,
  "ledger.entry.created": markDirty,
  "subscription.changed": markDirty,
};
