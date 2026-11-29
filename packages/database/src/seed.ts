import { randomUUID, scryptSync } from "node:crypto";
import { eq } from "drizzle-orm";
import { closeDatabase, db } from "./client.js";
import { ledgerAccounts, organizations, users } from "./schema/index.js";

function hashPassword(password: string): string {
  const salt = randomUUID();
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

const email = "demo@finflow.local";
const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);

let userId = existing[0]?.id;
if (!userId) {
  const inserted = await db
    .insert(users)
    .values({
      email,
      passwordHash: hashPassword("local-demo-password"),
      fullName: "FinFlow Demo",
    })
    .returning({ id: users.id });
  userId = inserted[0]?.id;
}

if (!userId) throw new Error("Unable to create demo user");

const slug = "finflow-demo";
let organizationId = (
  await db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1)
)[0]?.id;

if (!organizationId) {
  const inserted = await db
    .insert(organizations)
    .values({ ownerId: userId, name: "FinFlow Demo", slug })
    .returning({ id: organizations.id });
  organizationId = inserted[0]?.id;
}

if (!organizationId) throw new Error("Unable to create demo organization");

const accountNames = ["Demo customer wallet", "Demo clearing account", "Demo revenue account"];
for (const [index, name] of accountNames.entries()) {
  const present = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.name, name))
    .limit(1);
  if (present.length > 0) continue;
  await db.insert(ledgerAccounts).values({
    organizationId,
    ownerId: userId,
    name,
    currency: "USD",
    type: index === 2 ? "income" : "asset",
  });
}

await closeDatabase();
console.log("Seeded demo user, organization and ledger accounts");
