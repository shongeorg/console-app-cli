<script setup lang="ts">
import { formatAmount, formatDateTime, shortId, statusLabel, statusTone } from "../lib/format";
import { useFormValidation } from "../lib/validation";
import type { CreatePaymentInput, LedgerAccount, Payment } from "../types";
import DataTable, { type TableColumn } from "./DataTable.vue";

const props = defineProps<{
  payments: Payment[];
  accounts: LedgerAccount[];
  organizationId: string;
  busy: boolean;
}>();

const emit = defineEmits<{ create: [input: CreatePaymentInput] }>();

const columns: TableColumn[] = [
  { key: "id", label: "Платіж" },
  { key: "amount", label: "Сума" },
  { key: "status", label: "Статус" },
  { key: "source", label: "З рахунку" },
  { key: "destination", label: "На рахунок" },
  { key: "description", label: "Опис" },
  { key: "createdAt", label: "Створено" },
  { key: "key", label: "Ідемпотентність" },
];

const currencies = ["UAH", "USD", "EUR", "GBP", "PLN"];
const validation = useFormValidation({
  paymentSource: "Виберіть рахунок джерела.",
  paymentDestination: "Виберіть рахунок призначення.",
  paymentAmount: "Сума має бути цілим додатним числом у найменших одиницях валюти.",
  paymentCurrency: "Виберіть валюту платежу.",
  paymentDescription: "Опис може містити не більше 280 символів.",
  paymentKey: "Ключ має містити 8–128 символів: латинські літери, цифри, _ або -.",
});

function onInput(event: Event): void {
  validation.onInput(event);
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.name === "paymentDestination") {
    target.setCustomValidity("");
  }
}

function createPayment(event: Event): void {
  const form = event.currentTarget as HTMLFormElement;
  const values = validation.formValues(form);
  const source = values.paymentSource ?? "";
  const destination = values.paymentDestination ?? "";
  const destinationField = form.elements.namedItem("paymentDestination");

  if (source && source === destination) {
    const message = "Рахунок призначення має відрізнятися від рахунку джерела.";
    if (destinationField instanceof HTMLSelectElement) {
      destinationField.setCustomValidity(message);
      destinationField.reportValidity();
    }
    validation.errors.paymentDestination = message;
    return;
  }

  const description = values.paymentDescription?.trim();
  const idempotencyKey = values.paymentKey?.trim();
  emit("create", {
    sourceAccountId: source,
    destinationAccountId: destination,
    amountMinor: (values.paymentAmount ?? "").trim(),
    currency: values.paymentCurrency ?? "",
    ...(description ? { description } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}
</script>

<template>
  <h2 id="payments-heading">Платежі</h2>
  <div class="panel-grid">
    <form
      class="panel"
      aria-labelledby="payment-create-heading"
      @submit.prevent="createPayment"
      @input="onInput"
      @change="onInput"
      @blur.capture="validation.onBlur"
      @invalid.capture="validation.onInvalid"
    >
      <h3 id="payment-create-heading">Новий платіж</h3>
      <p class="muted">Організація: <code>{{ props.organizationId || "не вибрано" }}</code></p>

      <div class="field-row">
        <div class="field">
          <label for="payment-source">Рахунок джерела <span aria-hidden="true">*</span></label>
          <span id="payment-source-hint" class="hint">Рахунок, з якого списуються кошти.</span>
          <select
            id="payment-source"
            name="paymentSource"
            autocomplete="off"
            required
            :aria-invalid="validation.errors.paymentSource ? 'true' : 'false'"
            :aria-describedby="validation.describedBy('paymentSource', 'payment-source-hint')"
            :class="{ 'is-invalid': Boolean(validation.errors.paymentSource) }"
          >
            <option value="" disabled>Виберіть рахунок</option>
            <option v-for="account in props.accounts" :key="account.id" :value="account.id">
              {{ account.name }} · {{ account.currency }}
            </option>
          </select>
          <p v-if="validation.errors.paymentSource" id="paymentSource-error" class="error-msg">
            {{ validation.errors.paymentSource }}
          </p>
        </div>

        <div class="field">
          <label for="payment-destination">Рахунок призначення <span aria-hidden="true">*</span></label>
          <span id="payment-destination-hint" class="hint">Має відрізнятися від рахунку джерела.</span>
          <select
            id="payment-destination"
            name="paymentDestination"
            autocomplete="off"
            required
            :aria-invalid="validation.errors.paymentDestination ? 'true' : 'false'"
            :aria-describedby="validation.describedBy('paymentDestination', 'payment-destination-hint')"
            :class="{ 'is-invalid': Boolean(validation.errors.paymentDestination) }"
          >
            <option value="" disabled>Виберіть рахунок</option>
            <option v-for="account in props.accounts" :key="account.id" :value="account.id">
              {{ account.name }} · {{ account.currency }}
            </option>
          </select>
          <p
            v-if="validation.errors.paymentDestination"
            id="paymentDestination-error"
            class="error-msg"
          >
            {{ validation.errors.paymentDestination }}
          </p>
        </div>
      </div>

      <div class="field-row">
        <div class="field">
          <label for="payment-amount">Сума <span aria-hidden="true">*</span></label>
          <span id="payment-amount-hint" class="hint">Ціле число у найменших одиницях, наприклад 1250 = 12,50.</span>
          <input
            id="payment-amount"
            name="paymentAmount"
            autocomplete="off"
            type="text"
            inputmode="numeric"
            pattern="[0-9]+"
            autocorrect="off"
            spellcheck="false"
            required
            :aria-invalid="validation.errors.paymentAmount ? 'true' : 'false'"
            :aria-describedby="validation.describedBy('paymentAmount', 'payment-amount-hint')"
            :class="{ 'is-invalid': Boolean(validation.errors.paymentAmount) }"
          />
          <p v-if="validation.errors.paymentAmount" id="paymentAmount-error" class="error-msg">
            {{ validation.errors.paymentAmount }}
          </p>
        </div>

        <div class="field">
          <label for="payment-currency">Валюта <span aria-hidden="true">*</span></label>
          <span id="payment-currency-hint" class="hint">Трилітерний код ISO 4217.</span>
          <select
            id="payment-currency"
            name="paymentCurrency"
            autocomplete="off"
            required
            :aria-invalid="validation.errors.paymentCurrency ? 'true' : 'false'"
            :aria-describedby="validation.describedBy('paymentCurrency', 'payment-currency-hint')"
            :class="{ 'is-invalid': Boolean(validation.errors.paymentCurrency) }"
          >
            <option value="" disabled>Виберіть валюту</option>
            <option v-for="currency in currencies" :key="currency" :value="currency">
              {{ currency }}
            </option>
          </select>
          <p v-if="validation.errors.paymentCurrency" id="paymentCurrency-error" class="error-msg">
            {{ validation.errors.paymentCurrency }}
          </p>
        </div>
      </div>

      <div class="field">
        <label for="payment-description">Опис</label>
        <span id="payment-description-hint" class="hint">Необов’язково, до 280 символів.</span>
        <textarea
          id="payment-description"
          name="paymentDescription"
          autocomplete="off"
          maxlength="280"
          :aria-invalid="validation.errors.paymentDescription ? 'true' : 'false'"
          :aria-describedby="validation.describedBy('paymentDescription', 'payment-description-hint')"
          :class="{ 'is-invalid': Boolean(validation.errors.paymentDescription) }"
        ></textarea>
        <p v-if="validation.errors.paymentDescription" id="paymentDescription-error" class="error-msg">
          {{ validation.errors.paymentDescription }}
        </p>
      </div>

      <div class="field">
        <label for="payment-key">Ключ ідемпотентності</label>
        <span id="payment-key-hint" class="hint">Необов’язково; від 8 до 128 символів.</span>
        <input
          id="payment-key"
          name="paymentKey"
          autocomplete="off"
          type="text"
          pattern="[A-Za-z0-9_-]{8,128}"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          :aria-invalid="validation.errors.paymentKey ? 'true' : 'false'"
          :aria-describedby="validation.describedBy('paymentKey', 'payment-key-hint')"
          :class="{ 'is-invalid': Boolean(validation.errors.paymentKey) }"
        />
        <p v-if="validation.errors.paymentKey" id="paymentKey-error" class="error-msg">
          {{ validation.errors.paymentKey }}
        </p>
      </div>

      <p v-if="props.accounts.length < 2" class="empty-state">
        Для платежу потрібно щонайменше два рахунки.
      </p>
      <button
        class="button"
        type="submit"
        :disabled="busy || !props.organizationId || props.accounts.length < 2"
      >
        Надіслати навчальний платіж
      </button>
    </form>

    <div class="panel table-panel">
      <DataTable id="payments-table" caption="Платежі вибраної організації" :columns="columns">
        <tr v-for="payment in props.payments" :key="payment.id">
          <th scope="row"><code>{{ shortId(payment.id) }}</code></th>
          <td>{{ formatAmount(payment.amountMinor, payment.currency) }}</td>
          <td>
            <span class="badge" :data-tone="statusTone(payment.status)">
              {{ statusLabel(payment.status) }}
            </span>
          </td>
          <td><code>{{ shortId(payment.sourceAccountId) }}</code></td>
          <td><code>{{ shortId(payment.destinationAccountId) }}</code></td>
          <td>{{ payment.description || "—" }}</td>
          <td><time :datetime="payment.createdAt">{{ formatDateTime(payment.createdAt) }}</time></td>
          <td><code>{{ shortId(payment.idempotencyKey) }}</code></td>
        </tr>
      </DataTable>
      <p v-if="!props.payments.length" class="empty-state">Платежів у цій організації ще немає.</p>
    </div>
  </div>
</template>
