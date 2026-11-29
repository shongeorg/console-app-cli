import { startService } from "@finflow/shared";
import { identityService } from "./service.js";

await startService({
  serviceName: "identity",
  services: [identityService],
});
