import { describe, expect, it } from "vitest";
import { outboxRequeueValues } from "../../packages/database/src/schema/index.js";

describe("outbox requeue", () => {
  it("clears every lease and retry field so a replay cannot stay stuck", () => {
    expect(outboxRequeueValues).toEqual({
      publishedAt: null,
      status: "pending",
      lockedAt: null,
      lockedBy: null,
      nextAttemptAt: null,
      deadLetteredAt: null,
      attempts: 0,
      lastError: null,
    });
  });
});
