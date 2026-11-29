import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { organizationActions } from "./actions/organizations.js";

export const organizationService: ServiceSchema = {
  name: "organization",
  actions: {
    ...organizationActions,
    ...createHealthActions("organization", { readiness: checkDatabase }),
  },
};
