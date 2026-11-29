export type ApiMeta = {
  requestId: string;
  timestamp: string;
};

export type User = {
  id: string;
  email: string;
  fullName: string | null;
  status: string;
  createdAt: string;
};

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

export type AuthResult = AuthTokens & {
  user?: User | null;
  emailVerificationToken?: string | null;
};

export type Organization = {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
};

export type Payment = {
  id: string;
  organizationId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amountMinor: string;
  currency: string;
  description: string | null;
  status: string;
  idempotencyKey: string;
  correlationId: string;
  replayed: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Transaction = {
  id: string;
  paymentId: string | null;
  organizationId: string;
  amountMinor: string;
  currency: string;
  status: string;
  correlationId: string;
  createdAt: string;
  updatedAt: string;
};

export type LedgerAccount = {
  id: string;
  organizationId: string;
  ownerId: string | null;
  type: string;
  currency: string;
  name: string;
  status: string;
  createdAt: string;
};

export type LedgerEntry = {
  id: number;
  transactionId: string;
  accountId: string;
  side: "debit" | "credit";
  amountMinor: string;
  currency: string;
  createdAt: string;
};

export type Overview = {
  payments: number;
  transactions: number;
  ledgerEntries: number;
  organizations: number;
  generatedAt: string;
};

export type ListResult<T> = {
  items: T[];
};

export type ServicesResult = {
  nodeID: string;
  services: Record<string, unknown>[];
};

export type ServiceInfo = Record<string, unknown>;

export type HealthData = Record<string, unknown>;

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";

export type CreateAccountInput = {
  name: string;
  type: AccountType;
  currency: string;
  ownerId: string;
};

export type CreateOrganizationInput = {
  name: string;
  slug: string;
  ownerId: string;
};

export type CreatePaymentInput = {
  sourceAccountId: string;
  destinationAccountId: string;
  amountMinor: string;
  currency: string;
  description?: string;
  idempotencyKey?: string;
};

export type LoginInput = {
  email: string;
  password: string;
};

export type RegisterInput = LoginInput & {
  fullName?: string;
};
