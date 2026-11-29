import { startService } from "@finflow/shared";
import { apiKeysService } from "./service.js";

await startService({
  serviceName: "api-keys",
  services: [apiKeysService],
});
