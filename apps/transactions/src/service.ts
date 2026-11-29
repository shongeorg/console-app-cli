import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { transactionActions } from "./actions/transactions.js";
import { paymentEvents } from "./events/payment-events.js";
import { paymentStatusEvents } from "./events/payment-status-events.js";

export const transactionsService: ServiceSchema = {
  name: "transactions",
  actions: {
    ...transactionActions,
    ...createHealthActions("transactions", { readiness: checkDatabase }),
  },
  events: { ...paymentEvents, ...paymentStatusEvents },
};
