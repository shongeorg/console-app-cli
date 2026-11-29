import { env } from "@finflow/config";
import { Counter, Histogram, Registry } from "prom-client";

export const metricsRegistry = new Registry();

export const httpRequestsTotal = new Counter({
  name: "finflow_http_requests_total",
  help: "Total HTTP requests handled by the API gateway",
  labelNames: ["method", "route", "status"] as const,
  registers: [metricsRegistry],
});

export const actionDurationSeconds = new Histogram({
  name: "finflow_moleculer_action_duration_seconds",
  help: "Moleculer action duration in seconds",
  labelNames: ["action"] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

let tracingStarted = false;

export async function startTracing(serviceName: string): Promise<void> {
  if (env.OTEL_ENABLED !== "true" || tracingStarted) return;
  tracingStarted = true;

  const [{ NodeSDK }, { OTLPTraceExporter }, { getNodeAutoInstrumentations }] = await Promise.all([
    import("@opentelemetry/sdk-node"),
    import("@opentelemetry/exporter-trace-otlp-http"),
    import("@opentelemetry/auto-instrumentations-node"),
  ]);

  const sdk = new NodeSDK({
    serviceName: env.OTEL_SERVICE_NAME || serviceName,
    traceExporter: new OTLPTraceExporter({
      url: `${env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/$/, "")}/v1/traces`,
    }),
    instrumentations: [getNodeAutoInstrumentations()],
  });

  sdk.start();
}

export async function renderMetrics(): Promise<string> {
  return metricsRegistry.metrics();
}
