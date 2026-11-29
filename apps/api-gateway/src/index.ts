import { startService } from "@finflow/shared";
import { gatewayService } from "./service.js";

await startService({
  serviceName: "api-gateway",
  services: [gatewayService],
  exposeHealthHttp: false,
});
