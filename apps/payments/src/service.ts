import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { paymentActions } from "./actions/payments.js";

export const paymentsService: ServiceSchema = {
  name: "payments",
  actions: {
    ...paymentActions,
    ...createHealthActions("payments", { readiness: checkDatabase }),
  },
};
