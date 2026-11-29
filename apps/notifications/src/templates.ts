import type { notificationTemplates } from "@finflow/database";

type TemplateRow = typeof notificationTemplates.$inferSelect;

export type RenderedTemplate = {
  subject: string;
  body: string;
  source: "database" | "builtin";
};

const builtinInApp: Record<string, { subject: string; body: string }> = {
  "payment.created": {
    subject: "Payment created",
    body: "Payment {{paymentId}} for {{amountMinor}} {{currency}} was created.",
  },
  "transaction.created": {
    subject: "Transaction posted",
    body: "Transaction {{transactionId}} was posted.",
  },
  "ledger.entry.created": {
    subject: "Ledger entry created",
    body: "A new ledger entry was created for transaction {{transactionId}}.",
  },
  "subscription.changed": {
    subject: "Subscription changed",
    body: "Your subscription is now {{status}}.",
  },
};

export function findTemplate(
  code: string,
  channel: string,
  rows: readonly TemplateRow[],
): TemplateRow | undefined {
  const active = rows.filter((row) => row.status === "active");
  return (
    active.find((row) => row.code === code && row.channel === channel) ??
    active.find((row) => row.code === code)
  );
}

export function resolveTemplate(
  code: string,
  channel: string,
  rows: readonly TemplateRow[],
): RenderedTemplate | undefined {
  const row = findTemplate(code, channel, rows);
  if (row) return { subject: row.subject, body: row.body, source: "database" };

  const builtin = channel === "in_app" ? builtinInApp[code] : undefined;
  if (builtin) return { ...builtin, source: "builtin" };
  return undefined;
}

const allowedVariables = new Set([
  "eventType",
  "paymentId",
  "transactionId",
  "subscriptionId",
  "amountMinor",
  "currency",
  "status",
  "organizationId",
  "correlationId",
  "planCode",
]);

/** Whitelist event fields so arbitrary payload data never lands in a template. */
export function safeVariables(payload: Record<string, unknown>): Record<string, string> {
  const variables: Record<string, string> = { eventType: "" };
  for (const [key, value] of Object.entries(payload)) {
    if (!allowedVariables.has(key)) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
      variables[key] = String(value);
    }
  }
  return variables;
}

export function renderTemplate(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, key: string) => {
    return variables[key] ?? match;
  });
}
