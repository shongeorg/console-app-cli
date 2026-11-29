import type { CreateTransferRequest } from "@lab/contracts";

export type TransferView = {
  id: string;
  idempotencyKey: string;
  sourceWalletId: string;
  destinationWalletId: string;
  amountMinor: string;
  currency: string;
  state: "pending" | "posted" | "failed";
  correlationId: string;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  postedAt: string | null;
};

export type SubmitTransferInput = CreateTransferRequest & { idempotencyKey: string };
