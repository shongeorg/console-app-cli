import { randomUUID, scryptSync } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { closeDatabase, db } from "./client.js";
import {
  ledgerAccounts,
  notificationTemplates,
  organizationMembers,
  organizations,
  subscriptionPlans,
  subscriptions,
  users,
} from "./schema/index.js";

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

const membership = await db
  .select({ id: organizationMembers.id })
  .from(organizationMembers)
  .where(
    and(
      eq(organizationMembers.organizationId, organizationId),
      eq(organizationMembers.userId, userId),
    ),
  )
  .limit(1);
if (membership.length === 0) {
  await db.insert(organizationMembers).values({
    organizationId,
    userId,
    role: "owner",
  });
}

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

const plans = [
  {
    code: "free",
    name: "Free",
    priceMinor: "0",
    trialDays: 0,
    limits: { payments: 50, integrations: 1 },
  },
  {
    code: "starter",
    name: "Starter",
    priceMinor: "2900",
    trialDays: 14,
    limits: { payments: 1000, integrations: 3 },
  },
  {
    code: "pro",
    name: "Pro",
    priceMinor: "9900",
    trialDays: 14,
    limits: { payments: 10000, integrations: 10 },
  },
  {
    code: "business",
    name: "Business",
    priceMinor: "39900",
    trialDays: 30,
    limits: { payments: 100000, integrations: 50 },
  },
  {
    code: "enterprise",
    name: "Enterprise",
    priceMinor: "99900",
    trialDays: 30,
    limits: { payments: 1000000, integrations: 200 },
  },
];
for (const plan of plans) {
  await db.insert(subscriptionPlans).values(plan).onConflictDoNothing();
}

const now = new Date();
const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
const activeSubscription = await db
  .select({ id: subscriptions.id })
  .from(subscriptions)
  .where(eq(subscriptions.organizationId, organizationId))
  .limit(1);
if (activeSubscription.length === 0) {
  await db.insert(subscriptions).values({
    organizationId,
    planCode: "free",
    status: "active",
    currentPeriodStart: now,
    currentPeriodEnd: periodEnd,
  });
}

const templates = [
  {
    code: "payment.created",
    channel: "in_app",
    subject: "Payment created",
    body: "Payment {{paymentId}} for {{amountMinor}} {{currency}} was created.",
  },
  {
    code: "transaction.created",
    channel: "in_app",
    subject: "Transaction posted",
    body: "Transaction {{transactionId}} was posted.",
  },
  {
    code: "ledger.entry.created",
    channel: "in_app",
    subject: "Ledger entry created",
    body: "A new ledger entry was created for transaction {{transactionId}}.",
  },
  {
    code: "subscription.changed",
    channel: "in_app",
    subject: "Subscription changed",
    body: "Your subscription is now {{status}}.",
  },
];
for (const template of templates) {
  await db.insert(notificationTemplates).values(template).onConflictDoNothing();
}

await closeDatabase();
console.log("Seeded demo user, organization, accounts, plans and templates");
