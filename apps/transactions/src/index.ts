import { startService } from "@finflow/shared";
import { transactionsService } from "./service.js";

await startService({
  serviceName: "transactions",
  services: [transactionsService],
});
