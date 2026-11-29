import { describe, expect, test } from "bun:test";
import {
  findCommandCollisions,
  getCommand,
  getCommandsInfo,
} from "../../apps/cli/src/commands";
import { createCommandCompleter } from "../../apps/cli/src/utils/completion";
import { table } from "../../apps/cli/src/utils/table";

describe("Bun CLI command registry", () => {
  test("has no duplicate names or aliases", () => {
    expect(findCommandCollisions()).toEqual([]);
  });

  test("resolves command names and aliases", () => {
    expect(getCommand("transfer")?.name).toBe("transfer");
    expect(getCommand("pay")?.name).toBe("transfer");
    expect(getCommand("tx")?.name).toBe("show-transfer");
    expect(getCommand("hist")?.name).toBe("history");
    expect(getCommand("missing")).toBeNull();
  });

  test("describes every command for help output", () => {
    const info = getCommandsInfo();
    expect(info.length).toBeGreaterThan(10);
    for (const command of info) {
      expect(command.name.length).toBeGreaterThan(0);
      expect(command.description.length).toBeGreaterThan(0);
      expect(command.usage.length).toBeGreaterThan(0);
    }
  });
});

describe("Bun CLI helpers", () => {
  test("completes command prefixes case-insensitively", () => {
    const completer = createCommandCompleter(["transfer", "transfers", "health"]);
    expect(completer("TRANS")[0]).toEqual(["transfer", "transfers"]);
    expect(completer("heal")[0]).toEqual(["health"]);
  });

  test("renders tabular output", () => {
    const output = table([{ id: "tx_1", state: "posted" }]);
    expect(output).toContain("id");
    expect(output).toContain("state");
    expect(output).toContain("tx_1");
    expect(output).toContain("posted");
  });
});
