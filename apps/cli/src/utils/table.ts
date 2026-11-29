import { ANSI } from "./dd";

export type TableOptions = {
  columns?: readonly string[];
  colors?: Readonly<Record<number, (value: string) => string>>;
};

const ANSI_ESCAPE = String.fromCharCode(27);
const ANSI_PATTERN = new RegExp(`${ANSI_ESCAPE}\\[[0-9;]*m`, "g");

function visibleLength(value: string): number {
  return value.replace(ANSI_PATTERN, "").length;
}

function pad(value: string, width: number): string {
  const padding = width - visibleLength(value);
  return padding > 0 ? value + " ".repeat(padding) : value;
}

function line(widths: readonly number[], left: string, middle: string, right: string): string {
  return left + widths.map((width) => "─".repeat(width + 2)).join(middle) + right;
}

export function table(
  data: readonly (Readonly<Record<string, unknown>> | readonly unknown[])[],
  options: TableOptions = {},
): string {
  if (data.length === 0) return "No data to display";

  const first = data[0];
  const columns =
    options.columns ??
    (first && typeof first === "object" && !Array.isArray(first) ? Object.keys(first) : ["Value"]);
  const widths = columns.map((column) => Math.max(visibleLength(column), 5));

  const rows = data.map((item) =>
    columns.map((column) => {
      if (typeof item === "object" && item !== null && !Array.isArray(item)) {
        const value = (item as Readonly<Record<string, unknown>>)[column];
        return value === undefined || value === null ? "" : String(value);
      }
      const index = columns.indexOf(column);
      const value = (item as readonly unknown[])[index];
      return value === undefined || value === null ? "" : String(value);
    }),
  );

  for (const row of rows) {
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 0, visibleLength(cell));
    });
  }

  const output: string[] = [];
  output.push(line(widths, "┌", "┬", "┐"));
  output.push(
    `│${columns
      .map((column, index) => pad(` ${ANSI.bold}${column}${ANSI.reset} `, widths[index] ?? 0))
      .join("│")}│`,
  );
  output.push(line(widths, "├", "┼", "┤"));

  rows.forEach((row, rowIndex) => {
    output.push(
      `│${row
        .map((cell, index) => {
          const colored = options.colors?.[index]?.(cell) ?? cell;
          return pad(` ${colored} `, widths[index] ?? 0);
        })
        .join("│")}│`,
    );
    if (rowIndex < rows.length - 1 && (rowIndex + 1) % 10 === 0) {
      output.push(line(widths, "├", "┼", "┤"));
    }
  });

  output.push(line(widths, "└", "┴", "┘"));
  return output.join("\n");
}

export function list(values: Readonly<Record<string, unknown>>, title?: string): string {
  const entries = Object.entries(values);
  if (entries.length === 0) return "No data";
  const maxKeyLength = Math.max(...entries.map(([key]) => key.length));
  const output: string[] = [];
  if (title) output.push(`${ANSI.bold}${title}${ANSI.reset}`, "");
  for (const [key, value] of entries) {
    output.push(`  ${ANSI.cyan}${key.padEnd(maxKeyLength)}${ANSI.reset} : ${String(value)}`);
  }
  return output.join("\n");
}
