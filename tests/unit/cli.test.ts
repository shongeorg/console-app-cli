import { describe, expect, it } from "vitest";
import { findCommandCollisions, getCommand, getCommandsInfo } from "../../apps/cli/src/commands";

describe("CLI registry", () => {
  it("has no command or alias collisions", () => {
    expect(findCommandCollisions()).toEqual([]);
  });

  it("resolves aliases", () => {
    expect(getCommand("pay")).toBe(getCommand("payment"));
    expect(getCommand("tx")).toBe(getCommand("transaction"));
    expect(getCommand("unknown")).toBeNull();
  });

  it("exposes usage information", () => {
    const names = getCommandsInfo().map((command) => command.name);
    expect(names).toContain("health");
    expect(names).toContain("register");
    expect(names).toContain("payment");
    expect(names).toContain("analytics");
  });
});
