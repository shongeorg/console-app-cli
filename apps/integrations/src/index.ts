import { createHealthService, startService } from "@finflow/shared";

const serviceName = "integrations";

await startService({
  serviceName,
  services: [createHealthService(serviceName)],
});
