import { env } from "@finflow/config";
import { startService } from "@finflow/shared";
import { createRealtimeService, serviceName } from "./service.js";

const { server, schema } = createRealtimeService();

const broker = await startService({
  serviceName,
  services: [schema],
  // This service serves /health, /ready and Socket.IO from the same HTTP server.
  exposeHealthHttp: false,
});

try {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(env.PORT, "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });
} catch (error) {
  await broker.stop();
  throw error;
}
