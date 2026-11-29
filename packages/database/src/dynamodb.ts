import {
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ResourceInUseException,
  ResourceNotFoundException,
  waitUntilTableExists,
} from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { env } from "@lab/config";

const client = new DynamoDBClient({
  region: env.LAB_DYNAMODB_REGION,
  endpoint: env.LAB_DYNAMODB_ENDPOINT,
  credentials: {
    accessKeyId: env.LAB_DYNAMODB_ACCESS_KEY_ID,
    secretAccessKey: env.LAB_DYNAMODB_SECRET_ACCESS_KEY,
  },
  maxAttempts: 3,
});

export const dynamo = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

async function tableExists(tableName: string): Promise<boolean> {
  try {
    await client.send(new DescribeTableCommand({ TableName: tableName }));
    return true;
  } catch (error) {
    if (error instanceof ResourceNotFoundException) return false;
    throw error;
  }
}

async function ensureTable(
  tableName: string,
  attributeDefinitions: Array<{ AttributeName: string; AttributeType: "S" | "N" }>,
  keySchema: Array<{ AttributeName: string; KeyType: "HASH" | "RANGE" }>,
): Promise<void> {
  if (await tableExists(tableName)) return;
  try {
    await client.send(
      new CreateTableCommand({
        TableName: tableName,
        AttributeDefinitions: attributeDefinitions,
        KeySchema: keySchema,
        BillingMode: "PAY_PER_REQUEST",
      }),
    );
  } catch (error) {
    if (!(error instanceof ResourceInUseException)) throw error;
  }
  await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: tableName });
}

export async function ensureDynamoTables(): Promise<void> {
  await ensureTable(
    env.LAB_DYNAMODB_PROJECTIONS_TABLE,
    [
      { AttributeName: "pk", AttributeType: "S" },
      { AttributeName: "sk", AttributeType: "S" },
    ],
    [
      { AttributeName: "pk", KeyType: "HASH" },
      { AttributeName: "sk", KeyType: "RANGE" },
    ],
  );
  await ensureTable(
    env.LAB_DYNAMODB_PROCESSED_TABLE,
    [{ AttributeName: "eventId", AttributeType: "S" }],
    [{ AttributeName: "eventId", KeyType: "HASH" }],
  );
}

export async function closeDynamo(): Promise<void> {
  client.destroy();
}
