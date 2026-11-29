import { createHealthService, startService } from "@finflow/shared";

const serviceName = "realtime";

await startService({
  serviceName,
  services: [createHealthService(serviceName)],
});
