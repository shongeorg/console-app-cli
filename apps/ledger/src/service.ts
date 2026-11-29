import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { ledgerActions } from "./actions/ledger.js";
import { transactionEvents } from "./events/transaction-events.js";

export const ledgerService: ServiceSchema = {
  name: "ledger",
  actions: {
    ...ledgerActions,
    ...createHealthActions("ledger", { readiness: checkDatabase }),
  },
  events: transactionEvents,
};
