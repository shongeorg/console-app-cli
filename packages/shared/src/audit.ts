import type { Context } from "moleculer";

export type AuditEvent = {
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  organizationId?: string;
};

export async function recordAudit(ctx: Context, event: AuditEvent): Promise<void> {
  const meta = ctx.meta as Record<string, unknown>;
  const authorization = meta.authorization as
    | { user?: { id?: string }; memberships?: Record<string, unknown> }
    | undefined;

  await ctx.call(
    "audit.append",
    {
      tenantId: event.organizationId,
      actorId: authorization?.user?.id,
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId,
      metadata: event.metadata ?? {},
      traceId: meta.traceId,
      requestId: meta.requestId,
    },
    { meta: { internal: true } },
  );
}
