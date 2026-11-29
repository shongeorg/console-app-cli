import { env } from "@finflow/config";
import type { analyticsSnapshots } from "@finflow/database";
import type { Logger } from "moleculer";

type SnapshotRow = typeof analyticsSnapshots.$inferSelect;
type AttributeValue = { S?: string; N?: string; M?: Record<string, AttributeValue> };
type ProjectionItem = Record<string, AttributeValue>;
type QueryResult = { Items?: ProjectionItem[] };
type DynamoClient = { send(command: object): Promise<QueryResult> };
type DynamoSdk = {
  DynamoDBClient: new (config: { endpoint: string; region: string }) => DynamoClient;
  PutItemCommand: new (input: { TableName: string; Item: ProjectionItem }) => object;
  QueryCommand: new (input: {
    TableName: string;
    KeyConditionExpression: string;
    ExpressionAttributeValues: Record<string, AttributeValue>;
  }) => object;
};
type SdkBundle = { client: DynamoClient; sdk: DynamoSdk };

export const PROJECTION_TABLE = "finflow-analytics";
const specifier = "@aws-sdk/client-dynamodb";

let bundlePromise: Promise<SdkBundle> | undefined;

function projectionsEnabled(): boolean {
  return env.ANALYTICS_PROJECTIONS_ENABLED === "true";
}

/**
 * The SDK is loaded only when projections are enabled, so the service starts
 * even in deployments that do not install/provision DynamoDB.
 */
async function getBundle(): Promise<SdkBundle> {
  bundlePromise ??= import(specifier).then((loaded) => {
    const sdk = loaded as unknown as DynamoSdk;
    return {
      sdk,
      client: new sdk.DynamoDBClient({
        endpoint: env.DYNAMODB_ENDPOINT,
        region: env.DYNAMODB_REGION,
      }),
    };
  });
  return bundlePromise;
}

function toItem(row: SnapshotRow): ProjectionItem {
  const metrics: Record<string, AttributeValue> = {};
  for (const [key, value] of Object.entries(row.metrics)) {
    metrics[key] = typeof value === "number" ? { N: String(value) } : { S: value };
  }
  return {
    pk: { S: `ORG#${row.organizationId}` },
    sk: { S: `${row.periodStart.toISOString()}#${row.periodEnd.toISOString()}#${row.id}` },
    id: { S: row.id },
    organizationId: { S: row.organizationId },
    periodStart: { S: row.periodStart.toISOString() },
    periodEnd: { S: row.periodEnd.toISOString() },
    createdAt: { S: row.createdAt.toISOString() },
    metrics: { M: metrics },
  };
}

function fromItem(item: ProjectionItem): SnapshotRow | undefined {
  const id = item.id?.S;
  const organizationId = item.organizationId?.S;
  const periodStart = item.periodStart?.S;
  const periodEnd = item.periodEnd?.S;
  if (!id || !organizationId || !periodStart || !periodEnd) return undefined;

  const metrics: Record<string, number | string> = {};
  for (const [key, value] of Object.entries(item.metrics?.M ?? {})) {
    if (value.N !== undefined) metrics[key] = Number(value.N);
    else if (value.S !== undefined) metrics[key] = value.S;
  }

  return {
    id,
    organizationId,
    periodStart: new Date(periodStart),
    periodEnd: new Date(periodEnd),
    metrics,
    createdAt: item.createdAt?.S ? new Date(item.createdAt.S) : new Date(0),
  };
}

export async function writeSnapshotProjection(
  snapshot: SnapshotRow,
  logger?: Pick<Logger, "warn">,
): Promise<void> {
  if (!projectionsEnabled()) return;
  try {
    const { client, sdk } = await getBundle();
    await client.send(
      new sdk.PutItemCommand({ TableName: PROJECTION_TABLE, Item: toItem(snapshot) }),
    );
  } catch (error) {
    logger?.warn(
      { err: error, table: PROJECTION_TABLE },
      "DynamoDB projection write failed; PostgreSQL remains the source of truth",
    );
  }
}

/** Returns null only when DynamoDB is unusable; callers then read PostgreSQL. */
export async function readSnapshotProjections(
  organizationIds: readonly string[],
  logger?: Pick<Logger, "warn">,
): Promise<SnapshotRow[] | null> {
  if (!projectionsEnabled()) return null;
  try {
    const { client, sdk } = await getBundle();
    const rows: SnapshotRow[] = [];
    for (const organizationId of organizationIds) {
      const result = await client.send(
        new sdk.QueryCommand({
          TableName: PROJECTION_TABLE,
          KeyConditionExpression: "pk = :pk",
          ExpressionAttributeValues: { ":pk": { S: `ORG#${organizationId}` } },
        }),
      );
      for (const item of result.Items ?? []) {
        const row = fromItem(item);
        if (row) rows.push(row);
      }
    }
    return rows.sort(
      (a, b) => b.periodStart.getTime() - a.periodStart.getTime() || a.id.localeCompare(b.id),
    );
  } catch (error) {
    logger?.warn(
      { err: error, table: PROJECTION_TABLE },
      "DynamoDB projection read failed; falling back to PostgreSQL",
    );
    return null;
  }
}
