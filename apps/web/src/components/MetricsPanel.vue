<script setup lang="ts">
import { formatDateTime } from "../lib/format";
import type { Overview } from "../types";

defineProps<{
  overview: Overview | null;
  loading: boolean;
}>();
</script>

<template>
  <h2 id="metrics-heading">Огляд показників</h2>
  <p v-if="loading" class="muted">Завантажуємо показники…</p>
  <dl class="metric-grid">
    <div class="metric">
      <dt>Платежі</dt>
      <dd>{{ overview?.payments ?? "—" }}</dd>
    </div>
    <div class="metric">
      <dt>Транзакції</dt>
      <dd>{{ overview?.transactions ?? "—" }}</dd>
    </div>
    <div class="metric">
      <dt>Записи головної книги</dt>
      <dd>{{ overview?.ledgerEntries ?? "—" }}</dd>
    </div>
    <div class="metric">
      <dt>Організації</dt>
      <dd>{{ overview?.organizations ?? "—" }}</dd>
    </div>
  </dl>
  <p class="muted">
    <template v-if="overview">
      Згенеровано: <time :datetime="overview.generatedAt">{{ formatDateTime(overview.generatedAt) }}</time>
    </template>
    <template v-else>Показники стануть доступними після вибору організації.</template>
  </p>
</template>
