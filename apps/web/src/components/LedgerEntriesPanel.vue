<script setup lang="ts">
import { computed } from "vue";
import { formatAmount, formatDateTime, shortId, statusLabel, statusTone } from "../lib/format";
import { useFormValidation } from "../lib/validation";
import type { LedgerAccount, LedgerEntry } from "../types";
import DataTable, { type TableColumn } from "./DataTable.vue";

const props = defineProps<{
  entries: LedgerEntry[];
  accounts: LedgerAccount[];
  selectedAccountId: string;
  busy: boolean;
}>();

const emit = defineEmits<{ select: [accountId: string] }>();

const columns: TableColumn[] = [
  { key: "id", label: "Запис" },
  { key: "transaction", label: "Транзакція" },
  { key: "account", label: "Рахунок" },
  { key: "side", label: "Тип" },
  { key: "amount", label: "Сума" },
  { key: "currency", label: "Валюта" },
  { key: "createdAt", label: "Створено" },
];

const validation = useFormValidation({
  entryAccount: "Виберіть рахунок, для якого потрібно показати записи.",
});

const accountNames = computed<Record<string, string>>(() =>
  Object.fromEntries(props.accounts.map((account) => [account.id, account.name])),
);

function accountName(id: string): string {
  return accountNames.value[id] ?? shortId(id);
}

function showEntries(event: Event): void {
  const values = validation.formValues(event.currentTarget as HTMLFormElement);
  if (values.entryAccount) emit("select", values.entryAccount);
}
</script>

<template>
  <h2 id="entries-heading">Записи головної книги</h2>
  <div class="panel">
    <form
      class="filter-form"
      aria-labelledby="entry-filter-heading"
      @submit.prevent="showEntries"
      @input="validation.onInput"
      @change="validation.onInput"
      @blur.capture="validation.onBlur"
      @invalid.capture="validation.onInvalid"
    >
      <h3 id="entry-filter-heading">Вибір рахунку</h3>
      <div class="field">
        <label for="entry-account">Рахунок <span aria-hidden="true">*</span></label>
        <span id="entry-account-hint" class="hint">Записи оновлюються після натискання кнопки.</span>
        <select
          id="entry-account"
          name="entryAccount"
          autocomplete="off"
          required
          :value="props.selectedAccountId"
          :aria-invalid="validation.errors.entryAccount ? 'true' : 'false'"
          :aria-describedby="validation.describedBy('entryAccount', 'entry-account-hint')"
          :class="{ 'is-invalid': Boolean(validation.errors.entryAccount) }"
        >
          <option value="" disabled>Виберіть рахунок</option>
          <option v-for="account in props.accounts" :key="account.id" :value="account.id">
            {{ account.name }} · {{ account.currency }}
          </option>
        </select>
        <p v-if="validation.errors.entryAccount" id="entryAccount-error" class="error-msg">
          {{ validation.errors.entryAccount }}
        </p>
      </div>
      <button class="button" type="submit" :disabled="busy || !props.accounts.length">
        Показати записи
      </button>
    </form>

    <DataTable id="entries-table" caption="Записи вибраного рахунку" :columns="columns">
      <tr v-for="entry in props.entries" :key="entry.id">
        <th scope="row">{{ entry.id }}</th>
        <td><code>{{ shortId(entry.transactionId) }}</code></td>
        <td>{{ accountName(entry.accountId) }}</td>
        <td>
          <span class="badge" :data-tone="statusTone(entry.side)">
            {{ statusLabel(entry.side) }}
          </span>
        </td>
        <td>{{ formatAmount(entry.amountMinor, entry.currency) }}</td>
        <td>{{ entry.currency }}</td>
        <td><time :datetime="entry.createdAt">{{ formatDateTime(entry.createdAt) }}</time></td>
      </tr>
    </DataTable>
    <p v-if="!props.accounts.length" class="empty-state">Спочатку створіть рахунок у вибраній організації.</p>
    <p v-else-if="!props.entries.length" class="empty-state">Для вибраного рахунку записів ще немає.</p>
  </div>
</template>
