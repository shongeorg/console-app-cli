import { invalidateWallet } from "@lab/accounts";
import { CURRENCY, TOPIC_TRANSFERS, type CallInput, type VariantResult } from "../common";

export type TimingState = {
  roundTripMs: number;
  transactionMs: number;
};

export type Query = (
  text: string,
  values?: unknown[],
) => Promise<Array<Record<string, unknown>>>;

export function queryFactory(client: any, timing: TimingState): Query {
  return async (text, values) => {
    const start = performance.now();
    const rows = await client.unsafe(text, values);
    timing.roundTripMs += performance.now() - start;
    return rows as Array<Record<string, unknown>>;
  };
}

export function eventPayload(
  input: CallInput,
  amountMinor: bigint,
  eventType: "transfer.posted.v1" | "transfer.failed.v1",
  reason?: string,
): string {
  const event: Record<string, unknown> = {
    eventId: `evt_${crypto.randomUUID()}`,
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: input.correlationId,
    eventType,
    transferId: input.transferId,
    sourceWalletId: input.sourceWalletId,
    destinationWalletId: input.destinationWalletId,
    amountMinor: amountMinor.toString(),
    currency: CURRENCY,
  };
  if (reason) event.reason = reason.slice(0, 200);
  return JSON.stringify(event);
}

export async function insertOutboxEvent(
  query: Query,
  aggregateId: string,
  eventType: string,
  payload: string,
): Promise<void> {
  await query(
    `insert into transfers.outbox (id, aggregate_id, event_type, topic, payload, created_at)
     values ($1, $2, $3, $4, $5::jsonb, now())`,
    [crypto.randomUUID(), aggregateId, eventType, TOPIC_TRANSFERS, payload],
  );
}

export async function failTransfer(
  query: Query,
  input: CallInput,
  amountMinor: bigint,
  reason: string,
  consolidated: boolean,
): Promise<void> {
  const payload = eventPayload(input, amountMinor, "transfer.failed.v1", reason);
  if (consolidated) {
    await query(
      `with u as (
         update transfers.transfers set state = 'failed', failure_reason = $2::text, updated_at = now()
         where id = $1 returning id
       )
       insert into transfers.outbox (id, aggregate_id, event_type, topic, payload, created_at)
       select $3, u.id, 'transfer.failed.v1', $4, $5::jsonb, now() from u`,
      [input.transferId, reason.slice(0, 200), crypto.randomUUID(), TOPIC_TRANSFERS, payload],
    );
    return;
  }
  await query(
    `update transfers.transfers set state = 'failed', failure_reason = $2::text, updated_at = now() where id = $1`,
    [input.transferId, reason.slice(0, 200)],
  );
  await insertOutboxEvent(query, input.transferId, "transfer.failed.v1", payload);
}

export async function begin(query: Query): Promise<void> {
  await query("begin");
}

export async function commit(query: Query): Promise<void> {
  await query("commit");
}

export async function rollback(query: Query): Promise<void> {
  await query("rollback");
}

export function result(
  acquireMs: number,
  timing: TimingState,
  state: VariantResult["state"],
): VariantResult {
  return {
    acquireMs,
    roundTripMs: timing.roundTripMs,
    transactionMs: timing.transactionMs,
    state,
  };
}

export async function invalidate(input: CallInput): Promise<void> {
  await Promise.all([
    invalidateWallet(input.sourceWalletId),
    invalidateWallet(input.destinationWalletId),
  ]);
}
