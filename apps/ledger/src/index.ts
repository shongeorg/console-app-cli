import { startService } from "@finflow/shared";
import { ledgerService } from "./service.js";

await startService({
  serviceName: "ledger",
  services: [ledgerService],
});
