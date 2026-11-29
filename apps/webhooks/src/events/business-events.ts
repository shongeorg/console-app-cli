import { createLogger } from "@finflow/logger";
import type { Context } from "moleculer";
import { enqueueBusinessEvent } from "../delivery.js";

const logger = createLogger("webhooks");

async function handle(ctx: Context<Record<string, unknown>>, eventType: string): Promise<void> {
  try {
    await enqueueBusinessEvent(logger, eventType, ctx.params ?? {});
  } catch (error) {
    logger.error({ err: error, eventType }, "Unable to enqueue webhook deliveries");
  }
}

/** Business events re-emitted by the outbox relay. */
export const webhookBusinessEvents = {
  async "payment.created"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "payment.created");
  },
  async "transaction.created"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "transaction.created");
  },
  async "ledger.entry.created"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "ledger.entry.created");
  },
  async "subscription.changed"(ctx: Context<Record<string, unknown>>): Promise<void> {
    await handle(ctx, "subscription.changed");
  },
};
