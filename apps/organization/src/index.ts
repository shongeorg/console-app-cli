import { startService } from "@finflow/shared";
import { organizationService } from "./service.js";

await startService({
  serviceName: "organization",
  services: [organizationService],
});
