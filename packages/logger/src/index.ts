import { env } from "@finflow/config";
import pino, { type Logger } from "pino";

export type FinFlowLogger = Logger;

export function createLogger(service: string, traceId?: string): FinFlowLogger {
  return pino({
    level: env.LOG_LEVEL,
    base: {
      service,
      ...(traceId ? { traceId } : {}),
    },
    redact: {
      paths: [
        "password",
        "passwordHash",
        "accessToken",
        "refreshToken",
        "apiKey",
        "authorization",
        "req.headers.authorization",
      ],
      remove: true,
    },
  });
}
