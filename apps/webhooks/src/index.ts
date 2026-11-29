import { createHealthService, startService } from "@finflow/shared";

const serviceName = "webhooks";

await startService({
  serviceName,
  services: [createHealthService(serviceName)],
});
