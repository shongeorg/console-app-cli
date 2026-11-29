import { db, subscriptionPlans } from "@finflow/database";
import { authenticate } from "@finflow/shared";
import { asc, eq } from "drizzle-orm";
import type { Context } from "moleculer";
import { isInternal, requirePlan, viewPlan } from "../helpers.js";
import { planCodeParamsSchema } from "../schemas.js";

export const planActions = {
  async listPlans(ctx: Context) {
    if (!isInternal(ctx)) await authenticate(ctx);
    const rows = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.status, "active"))
      .orderBy(asc(subscriptionPlans.code));
    return { items: rows.map(viewPlan) };
  },

  async getPlan(ctx: Context) {
    if (!isInternal(ctx)) await authenticate(ctx);
    const { code } = planCodeParamsSchema.parse(ctx.params);
    return viewPlan(await requirePlan(code));
  },
};
