import { startService } from "@finflow/shared";
import { integrationsService } from "./service.js";

await startService({
  serviceName: "integrations",
  services: [integrationsService],
});
