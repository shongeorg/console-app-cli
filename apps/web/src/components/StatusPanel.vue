<script setup lang="ts">
import { computed } from "vue";
import { displayValue, healthTone, healthToneLabel } from "../lib/format";
import type { HealthData } from "../types";

const props = defineProps<{
  health: HealthData | null;
  ready: HealthData | null;
  loading: boolean;
}>();

const healthEntries = computed(() => Object.entries(props.health ?? {}));
const readyEntries = computed(() => Object.entries(props.ready ?? {}));
</script>

<template>
  <h2 id="status-heading">Стан сервісу</h2>
  <p v-if="loading" class="muted">Оновлюємо дані статусу…</p>
  <div class="status-grid">
    <article class="status-card">
      <h3><code>/health</code> — доступність</h3>
      <p>
        <span class="badge" :data-tone="healthTone(health)">
          {{ healthToneLabel(healthTone(health)) }}
        </span>
      </p>
      <dl v-if="healthEntries.length" class="key-values">
        <div v-for="[key, value] in healthEntries" :key="key">
          <dt>{{ key }}</dt>
          <dd>{{ displayValue(value) }}</dd>
        </div>
      </dl>
      <p v-else class="empty-state">Дані перевірки доступності ще не отримано.</p>
    </article>

    <article class="status-card">
      <h3><code>/ready</code> — готовність</h3>
      <p>
        <span class="badge" :data-tone="healthTone(ready)">
          {{ healthToneLabel(healthTone(ready)) }}
        </span>
      </p>
      <dl v-if="readyEntries.length" class="key-values">
        <div v-for="[key, value] in readyEntries" :key="key">
          <dt>{{ key }}</dt>
          <dd>{{ displayValue(value) }}</dd>
        </div>
      </dl>
      <p v-else class="empty-state">Дані перевірки готовності ще не отримано.</p>
    </article>
  </div>
</template>
