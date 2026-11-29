import { AppError } from "@finflow/shared";

export const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;

export function parseDay(value: string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new AppError("VALIDATION_ERROR", `Invalid date "${value}"`, 400);
  }
  return date;
}

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function resolveRange(
  from: string | undefined,
  to: string | undefined,
  defaults: { from?: string; to?: string } = {},
): { start: Date; end: Date } {
  const now = new Date();
  const start =
    parseDay(from) ??
    parseDay(defaults.from) ??
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));
  const end = parseDay(to) ?? parseDay(defaults.to) ?? now;
  const normalizedEnd = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()),
  );
  if (normalizedEnd.getTime() < start.getTime()) {
    throw new AppError("VALIDATION_ERROR", "from must not be after to", 400);
  }
  if ((normalizedEnd.getTime() - start.getTime()) / DAY_MS >= MAX_RANGE_DAYS) {
    throw new AppError("VALIDATION_ERROR", "Date range is too large", 400);
  }
  return { start, end: normalizedEnd };
}

export function enumerateDays(start: Date, end: Date): string[] {
  const keys: string[] = [];
  for (let time = start.getTime(); time <= end.getTime(); time += DAY_MS) {
    keys.push(dayKey(new Date(time)));
  }
  return keys;
}

export function currentUtcMonth(): { start: Date; end: Date } {
  const now = new Date();
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}
