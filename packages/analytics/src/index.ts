import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { QueryCommand, type QueryCommandInput, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { env } from "@lab/config";
import type { DomainEvent } from "@lab/contracts";
import { dynamo } from "@lab/database/dynamodb";
import { metrics } from "@lab/observability";
import { formatMinor } from "@lab/shared";

const DAY_MS = 86_400_000;

function dayKey(iso: string): string {
  return iso.slice(0, 10);
}

function processedPut(eventId: string, occurredAt: string) {
  return {
    Put: {
      TableName: env.LAB_DYNAMODB_PROCESSED_TABLE,
      Item: {
        eventId,
        occurredAt,
        expiresAt: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
      },
      ConditionExpression: "attribute_not_exists(eventId)",
    },
  };
}

function walletUpdate(
  walletId: string,
  day: string,
  field: "debitMinor" | "creditMinor",
  amount: string,
) {
  return {
    Update: {
      TableName: env.LAB_DYNAMODB_PROJECTIONS_TABLE,
      Key: { pk: `WALLET#${walletId}`, sk: `DAY#${day}` },
      UpdateExpression: `ADD ${field} :amount, eventCount :one SET updatedAt = :now`,
      ExpressionAttributeValues: {
        ":amount": Number(amount),
        ":one": 1,
        ":now": new Date().toISOString(),
      },
    },
  };
}

function failedUpdate(walletId: string, day: string) {
  return {
    Update: {
      TableName: env.LAB_DYNAMODB_PROJECTIONS_TABLE,
      Key: { pk: `WALLET#${walletId}`, sk: `DAY#${day}` },
      UpdateExpression: "ADD failedCount :one SET updatedAt = :now",
      ExpressionAttributeValues: { ":one": 1, ":now": new Date().toISOString() },
    },
  };
}

function accountUpdate(currency: string, day: string) {
  return {
    Update: {
      TableName: env.LAB_DYNAMODB_PROJECTIONS_TABLE,
      Key: { pk: "META#ACCOUNTS", sk: `DAY#${day}` },
      UpdateExpression: "ADD accountCount :one SET updatedAt = :now, currency = :currency",
      ExpressionAttributeValues: {
        ":one": 1,
        ":now": new Date().toISOString(),
        ":currency": currency,
      },
    },
  };
}

export type ProcessResult = "applied" | "duplicate";

function isDuplicateEventFailure(error: unknown): boolean {
  if (error instanceof ConditionalCheckFailedException) return true;
  if (typeof error !== "object" || error === null) return false;
  const name = "name" in error ? String(error.name) : "";
  const reasons = "CancellationReasons" in error ? error.CancellationReasons : undefined;
  if (name !== "TransactionCanceledException" || !Array.isArray(reasons)) return false;
  const first = reasons[0] as { Code?: string; code?: string } | undefined;
  return first?.Code === "ConditionalCheckFailed" || first?.code === "ConditionalCheckFailed";
}

export async function processEvent(event: DomainEvent): Promise<ProcessResult> {
  const day = dayKey(event.occurredAt);
  const actions: unknown[] = [];

  switch (event.eventType) {
    case "account.created.v1":
      actions.push(processedPut(event.eventId, event.occurredAt));
      actions.push(accountUpdate(event.currency, day));
      break;
    case "transfer.posted.v1":
      actions.push(processedPut(event.eventId, event.occurredAt));
      actions.push(
        walletUpdate(
          event.sourceWalletId,
          day,
          "debitMinor",
          formatMinor(BigInt(event.amountMinor)),
        ),
      );
      actions.push(
        walletUpdate(
          event.destinationWalletId,
          day,
          "creditMinor",
          formatMinor(BigInt(event.amountMinor)),
        ),
      );
      break;
    case "transfer.failed.v1":
      actions.push(processedPut(event.eventId, event.occurredAt));
      actions.push(failedUpdate(event.sourceWalletId, day));
      break;
  }

  try {
    await dynamo.send(new TransactWriteCommand({ TransactItems: actions as never }));
    metrics.dynamoWrites.inc({ result: "applied" });
    return "applied";
  } catch (error) {
    if (isDuplicateEventFailure(error)) {
      metrics.dynamoWrites.inc({ result: "duplicate" });
      return "duplicate";
    }
    metrics.dynamoWrites.inc({ result: "failed" });
    throw error;
  }
}

export async function queryWalletProjection(
  walletId: string,
  options: { day?: string; limit?: number } = {},
): Promise<Record<string, unknown>[]> {
  const limit = Math.min(options.limit ?? 50, 200);
  const params = {
    TableName: env.LAB_DYNAMODB_PROJECTIONS_TABLE,
    KeyConditionExpression: options.day ? "pk = :pk and sk = :sk" : "pk = :pk",
    ExpressionAttributeValues: options.day
      ? { ":pk": `WALLET#${walletId}`, ":sk": `DAY#${options.day}` }
      : { ":pk": `WALLET#${walletId}` },
    Limit: limit,
    ScanIndexForward: false,
  } satisfies QueryCommandInput;
  const result = await dynamo.send(new QueryCommand(params));
  return result.Items ?? [];
}

export async function rebuildProjection(
  events: DomainEvent[],
): Promise<{ applied: number; duplicates: number }> {
  let applied = 0;
  let duplicates = 0;
  for (const event of events) {
    const result = await processEvent(event);
    if (result === "applied") applied += 1;
    else duplicates += 1;
  }
  return { applied, duplicates };
}

export function bucketForDate(value: Date): string {
  return dayKey(new Date(value.getTime() - DAY_MS).toISOString());
}
