import { randomUUID } from "node:crypto";

export class DomainError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export class NotFoundError extends DomainError {
  constructor(entity: string) {
    super(`${entity} not found`, "NOT_FOUND");
    this.name = "NotFoundError";
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super(message, "CONFLICT");
    this.name = "ConflictError";
  }
}

export class ValidationError extends DomainError {
  constructor(message: string) {
    super(message, "VALIDATION_ERROR");
    this.name = "ValidationError";
  }
}

export function parseMinor(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "string") {
    if (!/^-?\d+$/.test(value))
      throw new ValidationError("amount must be an integer minor-unit string");
    return BigInt(value);
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new ValidationError("amount must be a safe integer when supplied as a number");
    }
    return BigInt(value);
  }
  throw new ValidationError("amount must be a string, bigint or safe integer");
}

export function positiveMinor(value: unknown): bigint {
  const amount = parseMinor(value);
  if (amount <= 0n) throw new ValidationError("amount must be greater than zero");
  return amount;
}

export function nonNegativeMinor(value: unknown): bigint {
  const amount = parseMinor(value);
  if (amount < 0n) throw new ValidationError("amount must not be negative");
  return amount;
}

export function formatMinor(value: bigint): string {
  return value.toString();
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export function correlationId(existing?: string | null): string {
  return existing?.trim() || randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export function backoffDelay(attempt: number, baseMs = 100, maxMs = 30_000): number {
  const exponential = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  const jitter = Math.floor(Math.random() * Math.min(250, exponential / 2 + 1));
  return exponential + jitter;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: { attempts: number; baseMs?: number; shouldRetry?: (error: unknown) => boolean },
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < options.attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const retryable = options.shouldRetry?.(error) ?? true;
      if (!retryable || attempt === options.attempts - 1) break;
      await sleep(backoffDelay(attempt, options.baseMs));
    }
  }
  throw lastError;
}

export function toPlainObject<T>(value: T): T {
  return value;
}
