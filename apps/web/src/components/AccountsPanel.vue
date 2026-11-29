<script setup lang="ts">
import { formatDateTime, shortId, statusLabel, statusTone } from "../lib/format";
import { useFormValidation } from "../lib/validation";
import type { AccountType, CreateAccountInput, LedgerAccount } from "../types";
import DataTable, { type TableColumn } from "./DataTable.vue";

const props = defineProps<{
  accounts: LedgerAccount[];
  userId: string;
  organizationId: string;
  busy: boolean;
}>();

const emit = defineEmits<{
  create: [input: CreateAccountInput];
  select: [accountId: string];
}>();

const columns: TableColumn[] = [
  { key: "name", label: "Рахунок" },
  { key: "type", label: "Тип" },
  { key: "currency", label: "Валюта" },
  { key: "id", label: "ID" },
  { key: "status", label: "Статус" },
  { key: "createdAt", label: "Створено" },
  { key: "actions", label: "Дія" },
];

const accountTypes: AccountType[] = [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
];
const currencies = ["UAH", "USD", "EUR", "GBP", "PLN"];

const validation = useFormValidation({
  accountName: "Вкажіть назву рахунку (до 160 символів).",
  accountType: "Виберіть тип рахунку.",
  accountCurrency: "Виберіть валюту рахунку.",
  accountOwner: "Вкажіть ID власника рахунку.",
});

function createAccount(event: Event): void {
  const values = validation.formValues(event.currentTarget as HTMLFormElement);
  emit("create", {
    name: values.accountName?.trim() ?? "",
    type: values.accountType as AccountType,
    currency: values.accountCurrency ?? "",
    ownerId: values.accountOwner?.trim() ?? "",
  });
}
</script>

<template>
  <h2 id="accounts-heading">Рахунки головної книги</h2>
  <div class="panel-grid">
    <form
      class="panel"
      aria-labelledby="account-create-heading"
      @submit.prevent="createAccount"
      @input="validation.onInput"
      @change="validation.onInput"
      @blur.capture="validation.onBlur"
      @invalid.capture="validation.onInvalid"
    >
      <h3 id="account-create-heading">Новий рахунок</h3>
      <p class="muted">Організація: <code>{{ props.organizationId || "не вибрано" }}</code></p>

      <div class="field">
        <label for="account-name">Назва <span aria-hidden="true">*</span></label>
        <span id="account-name-hint" class="hint">Наприклад, «Основний рахунок UAH».</span>
        <input
          id="account-name"
          name="accountName"
          autocomplete="off"
          type="text"
          maxlength="160"
          required
          :aria-invalid="validation.errors.accountName ? 'true' : 'false'"
          :aria-describedby="validation.describedBy('accountName', 'account-name-hint')"
          :class="{ 'is-invalid': Boolean(validation.errors.accountName) }"
        />
        <p v-if="validation.errors.accountName" id="accountName-error" class="error-msg">
          {{ validation.errors.accountName }}
        </p>
      </div>

      <div class="field-row">
        <div class="field">
          <label for="account-type">Тип <span aria-hidden="true">*</span></label>
          <span id="account-type-hint" class="hint">Тип визначає класифікацію рахунку.</span>
          <select
            id="account-type"
            name="accountType"
            autocomplete="off"
            required
            :aria-invalid="validation.errors.accountType ? 'true' : 'false'"
            :aria-describedby="validation.describedBy('accountType', 'account-type-hint')"
            :class="{ 'is-invalid': Boolean(validation.errors.accountType) }"
          >
            <option value="" disabled>Виберіть тип</option>
            <option v-for="type in accountTypes" :key="type" :value="type">
              {{ statusLabel(type) }}
            </option>
          </select>
          <p v-if="validation.errors.accountType" id="accountType-error" class="error-msg">
            {{ validation.errors.accountType }}
          </p>
        </div>

        <div class="field">
          <label for="account-currency">Валюта <span aria-hidden="true">*</span></label>
          <span id="account-currency-hint" class="hint">Трилітерний код ISO 4217.</span>
          <select
            id="account-currency"
            name="accountCurrency"
            autocomplete="off"
            required
            :aria-invalid="validation.errors.accountCurrency ? 'true' : 'false'"
            :aria-describedby="validation.describedBy('accountCurrency', 'account-currency-hint')"
            :class="{ 'is-invalid': Boolean(validation.errors.accountCurrency) }"
          >
            <option value="" disabled>Виберіть валюту</option>
            <option v-for="currency in currencies" :key="currency" :value="currency">
              {{ currency }}
            </option>
          </select>
          <p v-if="validation.errors.accountCurrency" id="accountCurrency-error" class="error-msg">
            {{ validation.errors.accountCurrency }}
          </p>
        </div>
      </div>

      <div class="field">
        <label for="account-owner">ID власника <span aria-hidden="true">*</span></label>
        <span id="account-owner-hint" class="hint">Ваш ID підставлено автоматично.</span>
        <input
          id="account-owner"
          name="accountOwner"
          autocomplete="off"
          type="text"
          :value="props.userId"
          readonly
          required
          :aria-invalid="validation.errors.accountOwner ? 'true' : 'false'"
          :aria-describedby="validation.describedBy('accountOwner', 'account-owner-hint')"
          :class="{ 'is-invalid': Boolean(validation.errors.accountOwner) }"
        />
        <p v-if="validation.errors.accountOwner" id="accountOwner-error" class="error-msg">
          {{ validation.errors.accountOwner }}
        </p>
      </div>

      <button class="button" type="submit" :disabled="busy || !props.organizationId">
        Створити рахунок
      </button>
    </form>

    <div class="panel table-panel">
      <DataTable id="accounts-table" caption="Рахунки вибраної організації" :columns="columns">
        <tr v-for="account in props.accounts" :key="account.id">
          <th scope="row">{{ account.name }}</th>
          <td>{{ statusLabel(account.type) }}</td>
          <td>{{ account.currency }}</td>
          <td><code>{{ shortId(account.id) }}</code></td>
          <td>
            <span class="badge" :data-tone="statusTone(account.status)">
              {{ statusLabel(account.status) }}
            </span>
          </td>
          <td><time :datetime="account.createdAt">{{ formatDateTime(account.createdAt) }}</time></td>
          <td>
            <button
              type="button"
              class="button secondary compact"
              @click="emit('select', account.id)"
            >
              Записи <span class="visually-hidden">для рахунку {{ account.name }}</span>
            </button>
          </td>
        </tr>
      </DataTable>
      <p v-if="!props.accounts.length" class="empty-state">
        Рахунків у цій організації ще немає. Створіть перший за допомогою форми ліворуч.
      </p>
    </div>
  </div>
</template>
