import { createHealthService, startService } from "@finflow/shared";

const serviceName = "billing";

await startService({
  serviceName,
  services: [createHealthService(serviceName)],
});
