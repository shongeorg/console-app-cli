import { createHealthService, startService } from "@finflow/shared";

const serviceName = "api-keys";

await startService({
  serviceName,
  services: [createHealthService(serviceName)],
});
