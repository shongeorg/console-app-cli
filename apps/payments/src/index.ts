import { startService } from "@finflow/shared";
import { paymentsService } from "./service.js";

await startService({
  serviceName: "payments",
  services: [paymentsService],
});
