import type { HealthData, ServiceInfo } from "../types";

const dateFormatter = new Intl.DateTimeFormat("uk-UA", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return dateFormatter.format(date);
}

export function shortId(value: string | null | undefined): string {
  if (!value) return "—";
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function minorDigits(currency: string): number {
  return ["JPY", "KRW", "VND"].includes(currency.toUpperCase()) ? 0 : 2;
}

function groupDigits(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
}

export function formatAmount(
  amountMinor: string | number | null | undefined,
  currency: string | null | undefined = null,
): string {
  if (amountMinor === null || amountMinor === undefined || amountMinor === "") return "—";
  const raw = String(amountMinor);
  if (!/^\d+$/.test(raw)) return raw;

  const digits = currency ? minorDigits(currency) : 2;
  if (digits === 0) {
    return `${groupDigits(raw)}${currency ? ` ${currency}` : ""}`;
  }

  const factor = 10n ** BigInt(digits);
  const major = groupDigits((BigInt(raw) / factor).toString());
  const minor = (BigInt(raw) % factor).toString().padStart(digits, "0");
  return `${major},${minor}${currency ? ` ${currency}` : ""}`;
}

const statusLabels: Record<string, string> = {
  active: "Активний",
  pending: "Очікує",
  completed: "Завершено",
  failed: "Помилка",
  refunded: "Повернуто",
  posted: "Проведено",
  reversed: "Скасовано",
  asset: "Актив",
  liability: "Зобов’язання",
  equity: "Капітал",
  income: "Дохід",
  expense: "Витрата",
  debit: "Дебет",
  credit: "Кредит",
};

export function statusLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return statusLabels[value.toLowerCase()] ?? value;
}

export function statusTone(value: string | null | undefined): "good" | "warn" | "neutral" {
  const normalized = (value ?? "").toLowerCase();
  if (["active", "completed", "posted", "ok", "ready", "healthy", "credit"].includes(normalized)) {
    return "good";
  }
  if (["pending", "failed", "degraded", "reversed", "debit"].includes(normalized)) return "warn";
  return "neutral";
}

export function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function healthTone(data: HealthData | null): "good" | "warn" | "neutral" {
  if (!data) return "neutral";
  const status = String(data.status ?? data.state ?? data.ready ?? "");
  const normalized = status.toLowerCase();
  if (["ok", "healthy", "ready", "up", "true"].includes(normalized)) return "good";
  if (["degraded", "down", "false"].includes(normalized)) return "warn";
  return "neutral";
}

export function healthToneLabel(tone: "good" | "warn" | "neutral"): string {
  if (tone === "good") return "Працює";
  if (tone === "warn") return "Проблеми";
  return "Немає даних";
}

function firstString(service: ServiceInfo, keys: string[]): string {
  for (const key of keys) {
    const value = service[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

export function serviceName(service: ServiceInfo): string {
  return (
    firstString(service, ["name", "service", "serviceName", "id", "nodeID"]) || "Невідомий сервіс"
  );
}

export function serviceVersion(service: ServiceInfo): string {
  return firstString(service, ["version", "ver", "status"]) || "—";
}

export function serviceDetails(service: ServiceInfo): string {
  return (
    Object.entries(service)
      .filter(([key]) => !["name", "service", "serviceName", "version", "ver"].includes(key))
      .map(([key, value]) => `${key}: ${displayValue(value)}`)
      .join(" · ") || "Додаткових даних немає"
  );
}
