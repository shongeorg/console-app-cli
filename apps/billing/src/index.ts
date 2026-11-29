import { startService } from "@finflow/shared";
import { billingService } from "./service.js";

await startService({
  serviceName: "billing",
  services: [billingService],
});
