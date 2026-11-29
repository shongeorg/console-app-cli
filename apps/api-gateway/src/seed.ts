import { closeRedis, createAccount, createFixtureWallets } from "@lab/accounts";
import { env } from "@lab/config";
import { closeDatabase } from "@lab/database";
import { createLogger } from "@lab/observability";
import { closeTransferSql, submitTransfer } from "@lab/transfers";

const log = createLogger("seed");

const fixtureWallets = await createFixtureWallets(200, env.LAB_LOAD_SEED, "1000000000000");
const demoA = await createAccount(
  { customerId: "synthetic-demo-a", currency: "USD", initialBalanceMinor: "250000" },
  "seed-demo-a",
);
const demoB = await createAccount(
  { customerId: "synthetic-demo-b", currency: "USD", initialBalanceMinor: "250000" },
  "seed-demo-b",
);

const transfer = await submitTransfer({
  idempotencyKey: "seed-demo-transfer-1",
  sourceWalletId: demoA.wallet.id,
  destinationWalletId: demoB.wallet.id,
  amountMinor: "12500",
  currency: "USD",
  correlationId: "seed-demo-transfer-1",
});

log.info(
  {
    fixtureWallets: fixtureWallets.length,
    demoTransfer: transfer.id,
    demoState: transfer.state,
  },
  "seed complete",
);

await closeRedis();
await closeTransferSql();
await closeDatabase();
