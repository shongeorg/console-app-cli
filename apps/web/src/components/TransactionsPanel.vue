<script setup lang="ts">
import { formatAmount, formatDateTime, shortId, statusLabel, statusTone } from "../lib/format";
import type { Transaction } from "../types";
import DataTable, { type TableColumn } from "./DataTable.vue";

defineProps<{ transactions: Transaction[] }>();

const columns: TableColumn[] = [
  { key: "id", label: "Транзакція" },
  { key: "payment", label: "Платіж" },
  { key: "amount", label: "Сума" },
  { key: "status", label: "Статус" },
  { key: "correlation", label: "Кореляція" },
  { key: "createdAt", label: "Створено" },
  { key: "updatedAt", label: "Оновлено" },
];
</script>

<template>
  <h2 id="transactions-heading">Транзакції</h2>
  <div class="panel table-panel">
    <DataTable id="transactions-table" caption="Транзакції вибраної організації" :columns="columns">
      <tr v-for="transaction in transactions" :key="transaction.id">
        <th scope="row"><code>{{ shortId(transaction.id) }}</code></th>
        <td><code>{{ shortId(transaction.paymentId) }}</code></td>
        <td>{{ formatAmount(transaction.amountMinor, transaction.currency) }}</td>
        <td>
          <span class="badge" :data-tone="statusTone(transaction.status)">
            {{ statusLabel(transaction.status) }}
          </span>
        </td>
        <td><code>{{ shortId(transaction.correlationId) }}</code></td>
        <td><time :datetime="transaction.createdAt">{{ formatDateTime(transaction.createdAt) }}</time></td>
        <td><time :datetime="transaction.updatedAt">{{ formatDateTime(transaction.updatedAt) }}</time></td>
      </tr>
    </DataTable>
    <p v-if="!transactions.length" class="empty-state">Транзакцій у цій організації ще немає.</p>
  </div>
</template>
