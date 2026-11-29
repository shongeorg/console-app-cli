import { z } from "zod";

export const CONTRACT_VERSION = 1;

export const currencies = ["USD", "EUR", "GBP"] as const;
export const currencySchema = z.enum(currencies);
export type Currency = z.infer<typeof currencySchema>;

const id = z.string().min(1).max(128);
const minorAmount = z.string().regex(/^\d+$/, "must be a non-negative integer minor amount");
const positiveMinorAmount = z
  .string()
  .regex(/^[1-9]\d*$/, "must be a positive integer minor amount");
const isoDate = z.string().datetime({ offset: true });

export const createAccountRequestSchema = z.object({
  customerId: id,
  currency: currencySchema,
  initialBalanceMinor: minorAmount,
});
export type CreateAccountRequest = z.infer<typeof createAccountRequestSchema>;

export const createTransferRequestSchema = z.object({
  sourceWalletId: id,
  destinationWalletId: id,
  amountMinor: positiveMinorAmount,
  currency: currencySchema,
  correlationId: z.string().min(1).max(128).optional(),
});
export type CreateTransferRequest = z.infer<typeof createTransferRequestSchema>;

export const loadSetupSchema = z.object({
  wallets: z.coerce.number().int().min(1).max(10000).default(200),
  seed: z.coerce.number().int().default(20261129),
  openingBalanceMinor: z
    .string()
    .regex(/^[1-9]\d*$/, "must be a positive integer minor amount")
    .default("1000000000000"),
});
export type LoadSetupRequest = z.infer<typeof loadSetupSchema>;

export const transferQuerySchema = z.object({
  status: z.enum(["posted", "failed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const envelope = {
  eventId: id,
  version: z.literal(CONTRACT_VERSION),
  occurredAt: isoDate,
  correlationId: id,
};

export const accountCreatedEventSchema = z.object({
  ...envelope,
  eventType: z.literal("account.created.v1"),
  accountId: id,
  walletId: id,
  currency: currencySchema,
});
export type AccountCreatedEvent = z.infer<typeof accountCreatedEventSchema>;

export const transferPostedEventSchema = z.object({
  ...envelope,
  eventType: z.literal("transfer.posted.v1"),
  transferId: id,
  sourceWalletId: id,
  destinationWalletId: id,
  amountMinor: positiveMinorAmount,
  currency: currencySchema,
});
export type TransferPostedEvent = z.infer<typeof transferPostedEventSchema>;

export const transferFailedEventSchema = z.object({
  ...envelope,
  eventType: z.literal("transfer.failed.v1"),
  transferId: id,
  sourceWalletId: id,
  destinationWalletId: id,
  amountMinor: positiveMinorAmount,
  currency: currencySchema,
  reason: z.string().min(1).max(200),
});
export type TransferFailedEvent = z.infer<typeof transferFailedEventSchema>;

export const domainEventSchema = z.discriminatedUnion("eventType", [
  accountCreatedEventSchema,
  transferPostedEventSchema,
  transferFailedEventSchema,
]);
export type DomainEvent = z.infer<typeof domainEventSchema>;

export type EventType = DomainEvent["eventType"];

export const EVENT_TOPICS = {
  "account.created.v1": "lab.accounts.v1",
  "transfer.posted.v1": "lab.transfers.v1",
  "transfer.failed.v1": "lab.transfers.v1",
} as const;

export function eventPartitionKey(event: DomainEvent): string {
  switch (event.eventType) {
    case "account.created.v1":
      return event.accountId;
    case "transfer.posted.v1":
    case "transfer.failed.v1":
      return event.transferId;
  }
}

export function parseDomainEvent(value: unknown): DomainEvent {
  return domainEventSchema.parse(value);
}
