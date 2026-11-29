import { startService } from "@finflow/shared";
import { auditService } from "./service.js";

await startService({
  serviceName: "audit",
  services: [auditService],
});
