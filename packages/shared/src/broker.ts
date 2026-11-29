import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { env } from "@finflow/config";
import { createLogger } from "@finflow/logger";
import { renderMetrics, startTracing } from "@finflow/observability";
import { ServiceBroker, type ServiceSchema } from "moleculer";

export function createBroker(serviceName: string): ServiceBroker {
  return new ServiceBroker({
    nodeID: `${serviceName}-${process.env.HOSTNAME ?? randomUUID().slice(0, 8)}`,
    namespace: env.MOLECULER_NAMESPACE,
    transporter: env.MOLECULER_TRANSPORTER as never,
    logger: {
      type: "Pino",
      options: {
        pino: {
          options: { level: env.LOG_LEVEL, name: serviceName },
        },
      },
    } as never,
  });
}

export type ServiceStartOptions = {
  serviceName: string;
  services: readonly ServiceSchema[];
  exposeHealthHttp?: boolean;
};

function createHealthHttpServer(broker: ServiceBroker, serviceName: string): Server {
  return createServer(async (req, res) => {
    const path = req.url?.split("?")[0];
    if (path === "/metrics") {
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4; charset=utf-8" });
      res.end(await renderMetrics());
      return;
    }
    if (path !== "/health" && path !== "/ready") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "NOT_FOUND" }));
      return;
    }

    try {
      const result = await broker.call<Record<string, unknown>>(`${serviceName}.${path.slice(1)}`);
      const ready = path === "/health" || result.ready !== false;
      res.writeHead(ready ? 200 : 503, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ready: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  });
}

export async function startService(options: ServiceStartOptions): Promise<ServiceBroker> {
  await startTracing(options.serviceName);
  const broker = createBroker(options.serviceName);

  for (const service of options.services) broker.createService(service);

  await broker.start();

  let healthServer: Server | undefined;
  if (options.exposeHealthHttp ?? true) {
    healthServer = createHealthHttpServer(broker, options.serviceName);
    await new Promise<void>((resolve, reject) => {
      healthServer?.once("error", reject);
      healthServer?.listen(env.PORT, "0.0.0.0", () => {
        healthServer?.off("error", reject);
        resolve();
      });
    });
  }

  const stop = async (signal: string): Promise<void> => {
    try {
      if (healthServer) {
        await new Promise<void>((resolve) => healthServer?.close(() => resolve()));
      }
      await broker.stop();
      process.exitCode = signal === "SIGTERM" ? 143 : 0;
    } catch (error) {
      process.exitCode = 1;
      createLogger(options.serviceName).error({ err: error }, "Failed to stop service");
    }
  };

  process.once("SIGINT", () => void stop("SIGINT"));
  process.once("SIGTERM", () => void stop("SIGTERM"));

  createLogger(options.serviceName).info(
    {
      service: options.serviceName,
      nodeID: broker.nodeID,
      httpPort: healthServer ? env.PORT : null,
    },
    "Moleculer service started",
  );

  return broker;
}
