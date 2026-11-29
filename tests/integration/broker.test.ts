import { createHealthService } from "@finflow/shared";
import { ServiceBroker } from "moleculer";
import { afterEach, describe, expect, it } from "vitest";

const brokers: ServiceBroker[] = [];

afterEach(async () => {
  await Promise.all(brokers.splice(0).map((broker) => broker.stop()));
});

describe("Moleculer broker", () => {
  it("discovers and calls a registered service action", async () => {
    const broker = new ServiceBroker({ transporter: false as never, logger: false });
    brokers.push(broker);
    broker.createService(createHealthService("probe"));

    await broker.start();

    const result = await broker.call<{ status: string; service: string }>("probe.health");
    expect(result).toMatchObject({ status: "ok", service: "probe" });
  });
});
