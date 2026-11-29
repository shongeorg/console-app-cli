import { processEvent } from "@lab/analytics";
import { env } from "@lab/config";
import { parseDomainEvent } from "@lab/contracts";
import { accountOutbox, closeDatabase, db, transferOutbox } from "@lab/database";
import { eq } from "drizzle-orm";

// Rebuild disposable DynamoDB projections from the authoritative Postgres
// outbox. Processed-event conditional writes make replay idempotent, and the
// bounded concurrency matches the live worker.
const [accountRows, transferRows] = await Promise.all([
  db
    .select({ payload: accountOutbox.payload })
    .from(accountOutbox)
    .where(eq(accountOutbox.status, "published")),
  db
    .select({ payload: transferOutbox.payload })
    .from(transferOutbox)
    .where(eq(transferOutbox.status, "published")),
]);

const events = [...accountRows, ...transferRows].map((row) => parseDomainEvent(row.payload));
let applied = 0;
let duplicates = 0;

try {
  for (let index = 0; index < events.length; index += env.LAB_ANALYTICS_CONCURRENCY) {
    const chunk = events.slice(index, index + env.LAB_ANALYTICS_CONCURRENCY);
    const results = await Promise.all(chunk.map((event) => processEvent(event)));
    for (const result of results) {
      if (result === "applied") applied += 1;
      else duplicates += 1;
    }
  }
  console.log(JSON.stringify({ events: events.length, applied, duplicates }));
} finally {
  await closeDatabase();
}
