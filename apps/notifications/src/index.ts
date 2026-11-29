import { startService } from "@finflow/shared";
import { notificationsService } from "./service.js";

await startService({
  serviceName: "notifications",
  services: [notificationsService],
});
