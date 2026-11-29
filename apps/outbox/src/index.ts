import { startService } from "@finflow/shared";
import { outboxService } from "./service.js";

await startService({
  serviceName: "outbox",
  services: [outboxService],
});
