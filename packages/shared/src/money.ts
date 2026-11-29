const CURRENCY_FORMATTERS = new Map<string, Intl.NumberFormat>();

export function parseMinorAmount(value: string): bigint {
  if (!/^\d+$/.test(value)) throw new Error("amountMinor must be an integer string");
  return BigInt(value);
}

export function formatMinorAmount(value: string | bigint, currency: string): string {
  const amount = typeof value === "string" ? parseMinorAmount(value) : value;
  let formatter = CURRENCY_FORMATTERS.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
    CURRENCY_FORMATTERS.set(currency, formatter);
  }
  return formatter.format(Number(amount) / 100);
}
