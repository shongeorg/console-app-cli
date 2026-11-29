import { AppError, authorizedOrganizationIds, requireTenant } from "@finflow/shared";
import type { Context } from "moleculer";

function isInternal(ctx: Context): boolean {
  return (ctx.meta as Record<string, unknown>).internal === true;
}

/**
 * A client either names one organization it belongs to, or gets the union of
 * organizations its token is authorized for. It is never a global scope.
 */
export async function scopeOrganizationIds(
  ctx: Context,
  organizationId: unknown,
): Promise<string[]> {
  if (typeof organizationId === "string" && organizationId.length > 0) {
    if (isInternal(ctx)) return [organizationId];
    return [(await requireTenant(ctx, organizationId)).organizationId];
  }
  if (isInternal(ctx)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "organizationId is required for internal analytics calls",
      400,
    );
  }
  return authorizedOrganizationIds(ctx);
}
