import { db, invoices } from "@finflow/database";
import { desc, eq } from "drizzle-orm";
import type { Context } from "moleculer";
import { scopedOrganization, viewInvoice } from "../helpers.js";
import { listInvoicesSchema } from "../schemas.js";

export const invoiceActions = {
  async listInvoices(ctx: Context) {
    const input = listInvoicesSchema.parse(ctx.params);
    const organizationId = await scopedOrganization(ctx, input.organizationId);
    const rows = await db
      .select()
      .from(invoices)
      .where(eq(invoices.organizationId, organizationId))
      .orderBy(desc(invoices.periodStart), desc(invoices.createdAt))
      .limit(input.limit)
      .offset(input.offset);
    return { items: rows.map(viewInvoice), limit: input.limit, offset: input.offset };
  },
};
