<script setup lang="ts">
import { onMounted, reactive, ref, watch } from "vue";
import AccountsPanel from "./components/AccountsPanel.vue";
import AuthPanel from "./components/AuthPanel.vue";
import LedgerEntriesPanel from "./components/LedgerEntriesPanel.vue";
import MetricsPanel from "./components/MetricsPanel.vue";
import OrganizationBar from "./components/OrganizationBar.vue";
import PaymentsPanel from "./components/PaymentsPanel.vue";
import ServicesPanel from "./components/ServicesPanel.vue";
import StatusPanel from "./components/StatusPanel.vue";
import TransactionsPanel from "./components/TransactionsPanel.vue";
import { api, errorMessage, type ApiResult } from "./lib/api";
import { notify, session } from "./lib/session";
import type {
  AuthResult,
  CreateAccountInput,
  CreateOrganizationInput,
  CreatePaymentInput,
  HealthData,
  LedgerAccount,
  LedgerEntry,
  ListResult,
  LoginInput,
  Organization,
  Overview,
  Payment,
  RegisterInput,
  ServiceInfo,
  ServicesResult,
  Transaction,
  User,
} from "./types";

type BusyKey =
  | "status"
  | "auth"
  | "organizations"
  | "account"
  | "payment"
  | "entries"
  | "overview"
  | "accounts"
  | "payments"
  | "transactions";

type AuthPayload =
  | { mode: "login"; values: LoginInput }
  | { mode: "register"; values: RegisterInput };

const { token, user, organizations, selectedOrgId, notice } = session;

const busy = reactive<Record<BusyKey, boolean>>({
  status: false,
  auth: false,
  organizations: false,
  account: false,
  payment: false,
  entries: false,
  overview: false,
  accounts: false,
  payments: false,
  transactions: false,
});

const health = ref<HealthData | null>(null);
const ready = ref<HealthData | null>(null);
const services = ref<ServiceInfo[]>([]);
const nodeId = ref("");
const overview = ref<Overview | null>(null);
const accounts = ref<LedgerAccount[]>([]);
const payments = ref<Payment[]>([]);
const transactions = ref<Transaction[]>([]);
const entries = ref<LedgerEntry[]>([]);
const selectedAccountId = ref("");

let scopedRequest = 0;
let entriesRequest = 0;

async function settle<T>(
  key: BusyKey,
  request: Promise<ApiResult<T>>,
  apply: (data: T) => void,
): Promise<T | undefined> {
  busy[key] = true;
  try {
    const result = await request;
    apply(result.data);
    return result.data;
  } catch (error) {
    notify(errorMessage(error), "error");
    return undefined;
  } finally {
    busy[key] = false;
  }
}

async function loadStatus(): Promise<void> {
  busy.status = true;
  try {
    const [healthResult, readyResult, servicesResult] = await Promise.allSettled([
      api.get<HealthData>("/health", { root: true, auth: false }),
      api.get<HealthData>("/ready", { root: true, auth: false }),
      api.get<ServicesResult>("/services", { root: true, auth: false }),
    ]);

    if (healthResult.status === "fulfilled") health.value = healthResult.value.data;
    else notify(errorMessage(healthResult.reason), "error");

    if (readyResult.status === "fulfilled") ready.value = readyResult.value.data;
    else notify(errorMessage(readyResult.reason), "error");

    if (servicesResult.status === "fulfilled") {
      services.value = servicesResult.value.data.services ?? [];
      nodeId.value = servicesResult.value.data.nodeID ?? "";
    } else {
      notify(errorMessage(servicesResult.reason), "error");
    }
  } finally {
    busy.status = false;
  }
}

async function loadOrganizations(): Promise<void> {
  await settle(
    "organizations",
    api.get<ListResult<Organization>>("/organizations"),
    (data) => {
      organizations.value = data.items ?? [];
      if (!organizations.value.some((org) => org.id === selectedOrgId.value)) {
        session.selectOrganization(organizations.value[0]?.id ?? "");
      }
    },
  );
}

async function loadScoped(): Promise<void> {
  const requestId = ++scopedRequest;
  const current = (): boolean => requestId === scopedRequest;
  const organizationId = selectedOrgId.value;

  if (!token.value || !organizationId) {
    overview.value = null;
    accounts.value = [];
    payments.value = [];
    transactions.value = [];
    entries.value = [];
    return;
  }


  await Promise.all([
    settle(
      "overview",
      api.get<Overview>("/analytics/overview", { query: { organizationId } }),
      (data) => {
        if (current()) overview.value = data;
      },
    ),
    settle(
      "accounts",
      api.get<ListResult<LedgerAccount>>("/ledger/accounts", { query: { organizationId } }),
      (data) => {
        if (!current()) return;
        accounts.value = data.items ?? [];
        if (!accounts.value.some((account) => account.id === selectedAccountId.value)) {
          selectedAccountId.value = accounts.value[0]?.id ?? "";
        }
      },
    ),
    settle(
      "payments",
      api.get<ListResult<Payment>>("/payments", { query: { organizationId } }),
      (data) => {
        if (current()) payments.value = data.items ?? [];
      },
    ),
    settle(
      "transactions",
      api.get<ListResult<Transaction>>("/transactions", { query: { organizationId } }),
      (data) => {
        if (current()) transactions.value = data.items ?? [];
      },
    ),
  ]);
}

async function loadEntries(): Promise<void> {
  const requestId = ++entriesRequest;
  const accountId = selectedAccountId.value;
  if (!accountId || !token.value) {
    entries.value = [];
    return;
  }

  await settle(
    "entries",
    api.get<ListResult<LedgerEntry>>("/ledger/entries", { query: { accountId } }),
    (data) => {
      if (requestId === entriesRequest) entries.value = data.items ?? [];
    },
  );
}

function clearDashboard(): void {
  scopedRequest += 1;
  entriesRequest += 1;
  overview.value = null;
  accounts.value = [];
  payments.value = [];
  transactions.value = [];
  entries.value = [];
  selectedAccountId.value = "";
}

async function refreshAll(): Promise<void> {
  await Promise.all([loadStatus(), token.value ? loadOrganizations() : Promise.resolve()]);
  if (token.value && selectedOrgId.value) await loadScoped();
  if (token.value && selectedAccountId.value) await loadEntries();
}

async function handleAuth(payload: AuthPayload): Promise<void> {
  busy.auth = true;
  try {
    const path = payload.mode === "login" ? "/auth/login" : "/auth/register";
    const result = await api.post<AuthResult>(path, payload.values);
    session.signIn(result.data);
    if (!result.data.user) {
      // Login rotates tokens without embedding the user profile.
      const profile = await api.get<User>("/auth/me");
      session.setUser(profile.data);
    }
    notify(payload.mode === "login" ? "Вхід виконано." : "Обліковий запис створено.", "success");
  } catch (error) {
    notify(errorMessage(error), "error");
  } finally {
    busy.auth = false;
  }
}

async function createOrganization(input: CreateOrganizationInput): Promise<void> {
  await settle("organizations", api.post<Organization>("/organizations", input), (data) => {
    organizations.value = [...organizations.value, data];
    session.selectOrganization(data.id);
    notify(`Організацію «${data.name}» створено.`, "success");
  });
}

async function createAccount(input: CreateAccountInput): Promise<void> {
  await settle(
    "account",
    api.post<LedgerAccount>("/ledger/accounts", {
      ...input,
      organizationId: selectedOrgId.value,
    }),
    (data) => {
      accounts.value = [...accounts.value, data];
      if (!selectedAccountId.value) selectedAccountId.value = data.id;
      notify(`Рахунок «${data.name}» створено.`, "success");
    },
  );
}

async function createPayment(input: CreatePaymentInput): Promise<void> {
  const result = await settle(
    "payment",
    api.post<Payment>("/payments", { ...input, organizationId: selectedOrgId.value }),
    (data) => {
      payments.value = [data, ...payments.value];
    },
  );
  if (result !== undefined) {
    notify("Навчальний платіж надіслано.", "success");
    await loadScoped();
  }
}

function selectOrganization(id: string): void {
  session.selectOrganization(id);
  const name = organizations.value.find((org) => org.id === id)?.name;
  notify(name ? `Вибрано організацію «${name}».` : "Організацію вибрано.", "success");
}

function selectAccount(id: string): void {
  if (selectedAccountId.value === id) {
    // The same account can be re-queried after new ledger entries arrive.
    entries.value = [];
    void loadEntries();
    return;
  }
  selectedAccountId.value = id;
}

function signOut(): void {
  session.signOut();
  notify("Ви вийшли з облікового запису.");
}

watch(token, (value) => {
  if (value) void loadOrganizations();
  else clearDashboard();
});

watch(selectedOrgId, (id) => {
  selectedAccountId.value = "";
  entries.value = [];
  if (id && token.value) void loadScoped();
});

watch(selectedAccountId, (id) => {
  entries.value = [];
  if (id && token.value) void loadEntries();
});

onMounted(async () => {
  await Promise.all([loadStatus(), token.value ? loadOrganizations() : Promise.resolve()]);
  if (token.value && selectedOrgId.value) await loadScoped();
  if (token.value && selectedAccountId.value) await loadEntries();
});
</script>

<template>
  <div class="app-shell">
    <a class="skip-link" href="#main-content">Перейти до основного вмісту</a>

    <header class="app-header">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false">
            <path d="M4 17.5 9.5 12l3.5 3.5L20 8.5" />
            <path d="M15 8.5h5v5" />
          </svg>
        </span>
        <span class="brand-copy">
          <strong>FinFlow</strong>
          <small>Локальна фінансова лабораторія</small>
        </span>
      </div>

      <div class="header-actions">
        <template v-if="token">
          <span class="user-chip">{{ user?.email }}</span>
          <button type="button" class="button secondary compact" @click="signOut">
            Вийти
          </button>
        </template>
        <button
          v-else
          type="button"
          class="button secondary compact"
          :disabled="busy.status"
          @click="loadStatus"
        >
          Оновити статус
        </button>
      </div>
    </header>

    <nav aria-label="Основна навігація" class="app-nav">
      <ul>
        <li><a href="#status">Стан сервісу</a></li>
        <template v-if="token">
          <li><a href="#organizations">Організації</a></li>
          <li><a href="#metrics">Показники</a></li>
          <li><a href="#accounts">Рахунки</a></li>
          <li><a href="#payments">Платежі</a></li>
          <li><a href="#transactions">Транзакції</a></li>
          <li><a href="#entries">Записи книги</a></li>
          <li><a href="#services">Сервіси</a></li>
        </template>
      </ul>
    </nav>

    <main>
      <h1 id="main-content" tabindex="-1">
        {{ token ? "Панель FinFlow" : "Вхід до FinFlow" }}
      </h1>
      <p class="lede">
        Керуйте навчальними платежами, переглядайте транзакції та записи головної книги.
        Реальні кошти не переміщуються.
      </p>

      <p class="notice" role="status" aria-live="polite" aria-atomic="true" :data-tone="notice.tone">
        {{ notice.message }}
      </p>

      <section id="status" class="panel" aria-labelledby="status-heading">
        <StatusPanel :health="health" :ready="ready" :loading="busy.status" />
      </section>

      <template v-if="token">
        <div class="toolbar">
          <button type="button" class="button secondary" :disabled="busy.status" @click="refreshAll">
            Оновити всі дані
          </button>
        </div>

        <section id="organizations" aria-labelledby="organizations-heading">
          <OrganizationBar
            :organizations="organizations"
            :selected-id="selectedOrgId"
            :user-id="user?.id ?? ''"
            :busy="busy.organizations"
            @select="selectOrganization"
            @create="createOrganization"
          />
        </section>

        <section id="metrics" class="panel" aria-labelledby="metrics-heading">
          <MetricsPanel :overview="overview" :loading="busy.overview" />
        </section>

        <section id="accounts" aria-labelledby="accounts-heading">
          <AccountsPanel
            :accounts="accounts"
            :user-id="user?.id ?? ''"
            :organization-id="selectedOrgId"
            :busy="busy.account"
            @create="createAccount"
            @select="selectAccount"
          />
        </section>

        <section id="payments" aria-labelledby="payments-heading">
          <PaymentsPanel
            :payments="payments"
            :accounts="accounts"
            :organization-id="selectedOrgId"
            :busy="busy.payment"
            @create="createPayment"
          />
        </section>

        <section id="transactions" aria-labelledby="transactions-heading">
          <TransactionsPanel :transactions="transactions" />
        </section>

        <section id="entries" aria-labelledby="entries-heading">
          <LedgerEntriesPanel
            :entries="entries"
            :accounts="accounts"
            :selected-account-id="selectedAccountId"
            :busy="busy.entries"
            @select="selectAccount"
          />
        </section>

        <section id="services" aria-labelledby="services-heading">
          <ServicesPanel :services="services" :node-id="nodeId" />
        </section>
      </template>

      <AuthPanel v-else :busy="busy.auth" @auth="handleAuth" />
    </main>

    <footer class="app-footer">
      <p>FinFlow — локальний навчальний застосунок. Платежі та рахунки є демонстраційними.</p>
      <p>API: <code>/api/v1</code> · стан: <code>/health</code>, <code>/ready</code>, <code>/services</code></p>
    </footer>
  </div>
</template>
