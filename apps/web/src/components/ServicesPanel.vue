<script setup lang="ts">
import { computed } from "vue";
import { serviceDetails, serviceName, serviceVersion } from "../lib/format";
import type { ServiceInfo } from "../types";
import DataTable, { type TableColumn } from "./DataTable.vue";

const props = defineProps<{
  services: ServiceInfo[];
  nodeId: string;
}>();

const columns: TableColumn[] = [
  { key: "name", label: "Сервіс" },
  { key: "version", label: "Версія / статус" },
  { key: "details", label: "Деталі" },
];

const sortedServices = computed(() =>
  [...props.services].sort((left, right) => serviceName(left).localeCompare(serviceName(right))),
);
</script>

<template>
  <h2 id="services-heading">Сервіси шлюзу</h2>
  <div class="panel table-panel">
    <p class="muted">
      Вузол: <code>{{ props.nodeId || "невідомий" }}</code>
    </p>
    <DataTable id="services-table" caption="Зареєстровані сервіси Moleculer" :columns="columns">
      <tr v-for="(service, index) in sortedServices" :key="`${serviceName(service)}-${index}`">
        <th scope="row">{{ serviceName(service) }}</th>
        <td>{{ serviceVersion(service) }}</td>
        <td>{{ serviceDetails(service) }}</td>
      </tr>
    </DataTable>
    <p v-if="!props.services.length" class="empty-state">Список сервісів ще не завантажено.</p>
  </div>
</template>
