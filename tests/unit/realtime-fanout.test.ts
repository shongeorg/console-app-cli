import { describe, expect, it } from "vitest";
import { deliverFanout, parseFanoutMessage } from "../../apps/realtime/src/service.js";

type Service = Parameters<typeof deliverFanout>[0];

function serviceWithIo(emits: string[][]): Service {
  const target = {
    to(room: string) {
      return {
        emit(event: string, ...args: unknown[]) {
          emits.push([room, event, ...args.map((arg) => JSON.stringify(arg))]);
        },
      };
    },
  };
  return { io: { of: () => target } } as unknown as Service;
}

describe("realtime cross-node fanout", () => {
  it("parses a valid fanout message", () => {
    const message = parseFanoutMessage(
      JSON.stringify({
        sourceNodeId: "node-a",
        namespace: "/",
        event: "ledger.posted",
        args: [{ id: "evt-1" }],
        rooms: ["org:1111"],
      }),
    );
    expect(message).toMatchObject({
      sourceNodeId: "node-a",
      namespace: "/",
      event: "ledger.posted",
      rooms: ["org:1111"],
    });
  });

  it("rejects malformed messages and events outside the whitelist", () => {
    expect(parseFanoutMessage("not-json")).toBeUndefined();
    expect(
      parseFanoutMessage(
        JSON.stringify({
          sourceNodeId: "node-a",
          namespace: "/",
          event: "internal.secret",
          args: [],
          rooms: ["org:1111"],
        }),
      ),
    ).toBeUndefined();
    expect(
      parseFanoutMessage(
        JSON.stringify({
          sourceNodeId: "node-a",
          namespace: "/",
          event: "ledger.posted",
          args: [],
          rooms: [42],
        }),
      ),
    ).toBeUndefined();
  });

  it("delivers once per safe room and ignores unsupported room prefixes", () => {
    const emits: string[][] = [];
    const service = serviceWithIo(emits);

    deliverFanout(service, {
      sourceNodeId: "node-a",
      namespace: "/",
      event: "notification.created",
      args: [{ id: "evt-1" }],
      rooms: ["user:u1", "org:o1", "user:u1", "socket:attacker"],
    });

    expect(emits).toHaveLength(2);
    expect(emits[0]?.[0]).toBe("user:u1");
    expect(emits[1]?.[0]).toBe("org:o1");
  });
});
