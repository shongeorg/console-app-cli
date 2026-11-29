import { db, ledgerEntries, organizations, payments, transactions } from "@finflow/database";
import { count } from "drizzle-orm";
import type { Context } from "moleculer";

export const analyticsActions = {
  async overview(_ctx: Context) {
    const [paymentCount] = await db.select({ value: count() }).from(payments);
    const [transactionCount] = await db.select({ value: count() }).from(transactions);
    const [entryCount] = await db.select({ value: count() }).from(ledgerEntries);
    const [organizationCount] = await db.select({ value: count() }).from(organizations);

    return {
      payments: paymentCount?.value ?? 0,
      transactions: transactionCount?.value ?? 0,
      ledgerEntries: entryCount?.value ?? 0,
      organizations: organizationCount?.value ?? 0,
      generatedAt: new Date().toISOString(),
    };
  },
};
