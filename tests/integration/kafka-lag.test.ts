import { describe, expect, test } from "bun:test";
import { env } from "@lab/config";
import { kafka } from "@lab/messaging";
import { readMetrics } from "@lab/observability";
import { recordLag } from "../../apps/analytics-worker/src/index";

describe("Kafka consumer lag", () => {
  test("reads real broker watermarks and exposes the gauge", async () => {
    const admin = kafka.admin();
    await admin.connect();
    try {
      // A probe group with a committed offset of 0 must show positive lag on a
      // topic that already contains events. This exercises the same code path
      // as the analytics worker's lag metric, not a mocked value.
      const groupId = `lab-lag-probe-${Date.now()}`;
      await admin.setOffsets({
        groupId,
        topic: env.LAB_KAFKA_TOPIC_TRANSFERS,
        partitions: [{ partition: 0, offset: "0" }],
      });

      const [watermarks, offsets] = await Promise.all([
        admin.fetchTopicOffsets(env.LAB_KAFKA_TOPIC_TRANSFERS),
        admin.fetchOffsets({ groupId, topics: [env.LAB_KAFKA_TOPIC_TRANSFERS] }),
      ]);
      const high = watermarks.find((entry) => entry.partition === 0)?.high ?? "0";
      const committed =
        offsets[0]?.partitions.find((entry) => entry.partition === 0)?.offset ?? "0";
      const lag = Number(high) - Number(committed);
      expect(lag).toBeGreaterThan(0);

      await recordLag(admin, groupId);
      const metrics = await readMetrics();
      const line = metrics
        .split("\n")
        .find((entry) =>
          entry.startsWith(`lab_kafka_consumer_lag{topic="${env.LAB_KAFKA_TOPIC_TRANSFERS}"`),
        );
      expect(line).toBeDefined();
    } finally {
      await admin.disconnect();
    }
  });
});
