import { startService } from "@finflow/shared";
import { analyticsService } from "./service.js";

await startService({
  serviceName: "analytics",
  services: [analyticsService],
});
