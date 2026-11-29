import { createHealthService, startService } from "@finflow/shared";

const serviceName = "notifications";

await startService({
  serviceName,
  services: [createHealthService(serviceName)],
});
