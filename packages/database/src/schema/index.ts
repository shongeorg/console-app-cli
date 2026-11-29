import { accountOutbox, accounts, wallets } from "./accounts";
import { ledgerEntries, ledgerPostings } from "./ledger";
import { transferOutbox, transfers } from "./transfers";

export * from "./accounts";
export * from "./ledger";
export * from "./transfers";

export const schema = {
  accounts,
  wallets,
  accountOutbox,
  transfers,
  transferOutbox,
  ledgerEntries,
  ledgerPostings,
};
