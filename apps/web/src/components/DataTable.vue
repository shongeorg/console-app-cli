<script setup lang="ts">
import { computed } from "vue";

export type TableColumn = {
  key: string;
  label: string;
};

const props = defineProps<{
  id: string;
  caption: string;
  columns: TableColumn[];
}>();

const captionId = computed(() => `${props.id}-caption`);
const labelVariables = computed<Record<string, string>>(() =>
  Object.fromEntries(
    props.columns.slice(0, 8).map((column, index) => [
      `--label-${index + 1}`,
      JSON.stringify(column.label),
    ]),
  ),
);
</script>

<template>
  <div
    class="table-region"
    role="region"
    tabindex="0"
    :aria-labelledby="captionId"
    :style="labelVariables"
  >
    <table class="data-table">
      <caption :id="captionId">{{ caption }}</caption>
      <thead>
        <tr>
          <th v-for="column in columns" :key="column.key" scope="col">
            {{ column.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <slot />
      </tbody>
    </table>
  </div>
</template>
