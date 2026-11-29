import { analyticsSnapshots, db } from "@finflow/database";
import { AppError, recordAudit, requireTenant } from "@finflow/shared";
import { desc, inArray } from "drizzle-orm";
import type { Context } from "moleculer";
import { buildBreakdown, buildTimeseries, countMetrics } from "../lib/aggregate.js";
import { cacheKey, invalidateCache, withCache } from "../lib/cache.js";
import { currentUtcMonth, DAY_MS } from "../lib/dates.js";
import { scopeOrganizationIds } from "../lib/scope.js";
import { readSnapshotProjections, writeSnapshotProjection } from "../projections/dynamodb.js";
import {
  rangeQuerySchema,
  scopedQuerySchema,
  snapshotListQuerySchema,
  snapshotQuerySchema,
} from "../schemas.js";

type SnapshotRow = typeof analyticsSnapshots.$inferSelect;

function viewSnapshot(row: SnapshotRow) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    metrics: row.metrics,
    createdAt: row.createdAt.toISOString(),
  };
}

function parseSnapshotPeriod(input: {
  periodStart?: string | undefined;
  periodEnd?: string | undefined;
}) {
  const month = currentUtcMonth();
  const start = input.periodStart ? new Date(`${input.periodStart}T00:00:00.000Z`) : month.start;
  const end = input.periodEnd
    ? new Date(new Date(`${input.periodEnd}T00:00:00.000Z`).getTime() + DAY_MS)
    : month.end;
  if (end.getTime() <= start.getTime()) {
    throw new AppError("VALIDATION_ERROR", "periodEnd must be after periodStart", 400);
  }
  if ((end.getTime() - start.getTime()) / DAY_MS > 366) {
    throw new AppError("VALIDATION_ERROR", "Snapshot period is too large", 400);
  }
  return { start, end };
}

export const analyticsActions = {
  /** Client calls are always limited to organizations authorized by the token. */
  async overview(ctx: Context) {
    const input = scopedQuerySchema.parse(ctx.params ?? {});
    const organizationIds = await scopeOrganizationIds(ctx, input.organizationId);
    const metrics = await withCache(cacheKey("overview", organizationIds), () =>
      countMetrics(organizationIds),
    );
    return { ...metrics, generatedAt: new Date().toISOString() };
  },

  async timeseries(ctx: Context) {
    const input = rangeQuerySchema.parse(ctx.params ?? {});
    const organizationIds = await scopeOrganizationIds(ctx, input.organizationId);
    return withCache(cacheKey("timeseries", organizationIds, `${input.from}:${input.to}`), () =>
      buildTimeseries(organizationIds, input.from, input.to),
    );
  },

  async breakdown(ctx: Context) {
    const input = rangeQuerySchema.parse(ctx.params ?? {});
    const organizationIds = await scopeOrganizationIds(ctx, input.organizationId);
    return withCache(cacheKey("breakdown", organizationIds, `${input.from}:${input.to}`), () =>
      buildBreakdown(organizationIds, input.from, input.to),
    );
  },

  async refreshSnapshot(ctx: Context) {
    const input = snapshotQuerySchema.parse(ctx.params);
    const tenant = await requireTenant(ctx, input.organizationId, "admin");
    const { start, end } = parseSnapshotPeriod(input);
    const counts = await countMetrics([tenant.organizationId], { start, end });
    const metrics: Record<string, number | string> = { ...counts };

    const rows = await db
      .insert(analyticsSnapshots)
      .values({
        organizationId: tenant.organizationId,
        periodStart: start,
        periodEnd: end,
        metrics,
      })
      .onConflictDoUpdate({
        target: [
          analyticsSnapshots.organizationId,
          analyticsSnapshots.periodStart,
          analyticsSnapshots.periodEnd,
        ],
        set: { metrics },
      })
      .returning();
    const snapshot = rows[0];
    if (!snapshot) throw new AppError("INTERNAL", "Unable to refresh analytics snapshot", 500);

    await writeSnapshotProjection(snapshot, ctx.service?.logger);
    invalidateCache();
    await recordAudit(ctx, {
      action: "analytics.snapshot.refreshed",
      targetType: "analytics_snapshot",
      targetId: snapshot.id,
      organizationId: tenant.organizationId,
      metadata: {
        periodStart: start.toISOString(),
        periodEnd: end.toISOString(),
      },
    });
    return viewSnapshot(snapshot);
  },

  async listSnapshots(ctx: Context) {
    const input = snapshotListQuerySchema.parse(ctx.params ?? {});
    const organizationIds = await scopeOrganizationIds(ctx, input.organizationId);
    if (organizationIds.length === 0) {
      return { items: [], limit: input.limit, offset: input.offset, source: "postgres" };
    }

    const projected = await readSnapshotProjections(organizationIds, ctx.service?.logger);
    if (projected !== null) {
      return {
        items: projected.slice(input.offset, input.offset + input.limit).map(viewSnapshot),
        limit: input.limit,
        offset: input.offset,
        source: "dynamodb",
      };
    }

    const rows = await db
      .select()
      .from(analyticsSnapshots)
      .where(inArray(analyticsSnapshots.organizationId, organizationIds))
      .orderBy(desc(analyticsSnapshots.periodStart), desc(analyticsSnapshots.createdAt))
      .limit(input.limit)
      .offset(input.offset);
    return {
      items: rows.map(viewSnapshot),
      limit: input.limit,
      offset: input.offset,
      source: "postgres",
    };
  },
};
