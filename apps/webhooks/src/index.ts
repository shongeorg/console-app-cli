import { startService } from "@finflow/shared";
import { webhooksService } from "./service.js";

await startService({
  serviceName: "webhooks",
  services: [webhooksService],
});
