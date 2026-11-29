import { checkDatabase } from "@finflow/database";
import { createHealthActions } from "@finflow/shared";
import type { ServiceSchema } from "moleculer";
import { auditActions } from "./actions/audit.js";

const healthActions = createHealthActions("audit", {
  readiness: async () => {
    try {
      return await checkDatabase();
    } catch {
      return false;
    }
  },
});

export const auditService: ServiceSchema = {
  name: "audit",
  actions: {
    ...auditActions,
    ...healthActions,
  },
};
