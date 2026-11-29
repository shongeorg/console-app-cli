<script setup lang="ts">
import { useFormValidation } from "../lib/validation";
import type { CreateOrganizationInput, Organization } from "../types";

defineProps<{
  organizations: Organization[];
  selectedId: string;
  userId: string;
  busy: boolean;
}>();

const emit = defineEmits<{
  select: [id: string];
  create: [input: CreateOrganizationInput];
}>();

const selectorValidation = useFormValidation({
  organization: "Виберіть організацію зі списку.",
});
const createValidation = useFormValidation({
  orgName: "Вкажіть назву організації (до 160 символів).",
  orgSlug: "Використовуйте 2–64 символи: латинські літери, цифри та дефіс.",
  ownerId: "Вкажіть ID власника організації.",
});

function selectOrganization(event: Event): void {
  const values = selectorValidation.formValues(event.currentTarget as HTMLFormElement);
  if (values.organization) emit("select", values.organization);
}

function createOrganization(event: Event): void {
  const values = createValidation.formValues(event.currentTarget as HTMLFormElement);
  emit("create", {
    name: values.orgName?.trim() ?? "",
    slug: (values.orgSlug ?? "").trim().toLowerCase(),
    ownerId: values.ownerId?.trim() ?? "",
  });
}
</script>

<template>
  <h2 id="organizations-heading">Організації</h2>
  <div class="panel-grid">
    <form
      class="panel"
      aria-labelledby="org-select-heading"
      @submit.prevent="selectOrganization"
      @input="selectorValidation.onInput"
      @change="selectorValidation.onInput"
      @blur.capture="selectorValidation.onBlur"
      @invalid.capture="selectorValidation.onInvalid"
    >
      <h3 id="org-select-heading">Активна організація</h3>
      <p class="muted">Усі списки нижче показують дані вибраної організації.</p>
      <div class="field">
        <label for="organization-select">Організація <span aria-hidden="true">*</span></label>
        <span id="organization-hint" class="hint">Зміна організації застосовується після кнопки «Вибрати».</span>
        <select
          id="organization-select"
          name="organization"
          autocomplete="off"
          required
          :value="selectedId"
          :aria-invalid="selectorValidation.errors.organization ? 'true' : 'false'"
          :aria-describedby="selectorValidation.describedBy('organization', 'organization-hint')"
          :class="{ 'is-invalid': Boolean(selectorValidation.errors.organization) }"
        >
          <option value="" disabled>Виберіть організацію</option>
          <option v-for="org in organizations" :key="org.id" :value="org.id">
            {{ org.name }} · {{ org.slug }}
          </option>
        </select>
        <p v-if="selectorValidation.errors.organization" id="organization-error" class="error-msg">
          {{ selectorValidation.errors.organization }}
        </p>
      </div>
      <p v-if="!organizations.length" class="empty-state">
        Організацій ще немає. Створіть першу за допомогою форми поруч.
      </p>
      <button class="button" type="submit" :disabled="busy || !organizations.length">Вибрати</button>
    </form>

    <form
      class="panel"
      aria-labelledby="org-create-heading"
      @submit.prevent="createOrganization"
      @input="createValidation.onInput"
      @change="createValidation.onInput"
      @blur.capture="createValidation.onBlur"
      @invalid.capture="createValidation.onInvalid"
    >
      <h3 id="org-create-heading">Нова організація</h3>
      <p class="muted">Поля зі зірочкою <span aria-hidden="true">*</span> є обов’язковими.</p>

      <div class="field">
        <label for="org-name">Назва <span aria-hidden="true">*</span></label>
        <span id="org-name-hint" class="hint">Наприклад, «Навчальна лабораторія».</span>
        <input
          id="org-name"
          name="orgName"
          autocomplete="off"
          type="text"
          maxlength="160"
          required
          :aria-invalid="createValidation.errors.orgName ? 'true' : 'false'"
          :aria-describedby="createValidation.describedBy('orgName', 'org-name-hint')"
          :class="{ 'is-invalid': Boolean(createValidation.errors.orgName) }"
        />
        <p v-if="createValidation.errors.orgName" id="orgName-error" class="error-msg">
          {{ createValidation.errors.orgName }}
        </p>
      </div>

      <div class="field">
        <label for="org-slug">Slug <span aria-hidden="true">*</span></label>
        <span id="org-slug-hint" class="hint">Нижній регістр, цифри та дефіс, 2–64 символи.</span>
        <input
          id="org-slug"
          name="orgSlug"
          autocomplete="off"
          type="text"
          pattern="[a-z0-9-]{2,64}"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          required
          :aria-invalid="createValidation.errors.orgSlug ? 'true' : 'false'"
          :aria-describedby="createValidation.describedBy('orgSlug', 'org-slug-hint')"
          :class="{ 'is-invalid': Boolean(createValidation.errors.orgSlug) }"
        />
        <p v-if="createValidation.errors.orgSlug" id="orgSlug-error" class="error-msg">
          {{ createValidation.errors.orgSlug }}
        </p>
      </div>

      <div class="field">
        <label for="org-owner">ID власника <span aria-hidden="true">*</span></label>
        <span id="org-owner-hint" class="hint">Ваш ID підставлено автоматично.</span>
        <input
          id="org-owner"
          name="ownerId"
          autocomplete="off"
          type="text"
          :value="userId"
          readonly
          required
          :aria-invalid="createValidation.errors.ownerId ? 'true' : 'false'"
          :aria-describedby="createValidation.describedBy('ownerId', 'org-owner-hint')"
          :class="{ 'is-invalid': Boolean(createValidation.errors.ownerId) }"
        />
        <p v-if="createValidation.errors.ownerId" id="ownerId-error" class="error-msg">
          {{ createValidation.errors.ownerId }}
        </p>
      </div>

      <button class="button" type="submit" :disabled="busy">Створити організацію</button>
    </form>
  </div>
</template>
