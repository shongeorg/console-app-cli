import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { authActions } from "./actions/auth.js";

export const identityService: ServiceSchema = {
  name: "identity",
  actions: {
    ...authActions,
    ...createHealthActions("identity", { readiness: checkDatabase }),
  },
};
