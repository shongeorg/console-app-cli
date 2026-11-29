export const supportedWebhookEvents = [
  "payment.created",
  "transaction.created",
  "ledger.entry.created",
  "subscription.changed",
] as const;

export type SupportedWebhookEvent = (typeof supportedWebhookEvents)[number];

export function isSupportedWebhookEvent(value: string): value is SupportedWebhookEvent {
  return (supportedWebhookEvents as readonly string[]).includes(value);
}
