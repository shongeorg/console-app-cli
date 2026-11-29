import type { ActionSchema, Service, ServiceSchema } from "moleculer";

export type HealthServiceOptions = {
  dependencies?: readonly string[];
  readiness?: () => Promise<boolean> | boolean;
};

export type HealthActions = Record<string, ActionSchema>;

export function createHealthActions(
  serviceName: string,
  options: HealthServiceOptions = {},
): HealthActions {
  const dependencies = options.dependencies ?? [];

  const health = async function healthAction(this: Service) {
    return {
      status: "ok",
      service: serviceName,
      nodeID: this.broker.nodeID,
      uptimeSeconds: Number(process.uptime().toFixed(3)),
      timestamp: new Date().toISOString(),
    };
  };

  const ready = async function readyAction(this: Service) {
    const checks = Object.fromEntries(
      await Promise.all(
        dependencies.map(async (dependency) => {
          try {
            const result = await this.broker.call(`${dependency}.health`);
            return [dependency, Boolean(result && typeof result === "object")];
          } catch {
            return [dependency, false];
          }
        }),
      ),
    );
    const custom = options.readiness ? await options.readiness() : true;
    const ready = custom && Object.values(checks).every(Boolean);
    return {
      ready,
      service: serviceName,
      checks,
      timestamp: new Date().toISOString(),
    };
  };

  return {
    health: health as unknown as ActionSchema,
    ready: ready as unknown as ActionSchema,
  };
}

export function createHealthService(
  serviceName: string,
  options: HealthServiceOptions = {},
): ServiceSchema {
  return {
    name: serviceName,
    actions: createHealthActions(serviceName, options),
  };
}
