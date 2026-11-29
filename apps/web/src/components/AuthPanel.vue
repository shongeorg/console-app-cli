<script setup lang="ts">
import { ref } from "vue";
import { useFormValidation } from "../lib/validation";
import type { LoginInput, RegisterInput } from "../types";

type AuthEvent =
  | { mode: "login"; values: LoginInput }
  | { mode: "register"; values: RegisterInput };

const emit = defineEmits<{ auth: [payload: AuthEvent] }>();
defineProps<{ busy: boolean }>();

const loginValidation = useFormValidation({
  loginEmail: "Введіть адресу у форматі name@example.com.",
  loginPassword: "Введіть пароль облікового запису.",
});
const registerValidation = useFormValidation({
  registerEmail: "Введіть адресу у форматі name@example.com.",
  registerPassword: "Пароль має містити щонайменше 12 символів.",
  fullName: "Вкажіть ім’я або залиште поле порожнім.",
});

const showLoginPassword = ref(false);
const showRegisterPassword = ref(false);

function signIn(event: Event): void {
  const values = loginValidation.formValues(event.currentTarget as HTMLFormElement);
  emit("auth", {
    mode: "login",
    values: {
      email: values.loginEmail?.trim() ?? "",
      password: values.loginPassword ?? "",
    },
  });
}

function signUp(event: Event): void {
  const values = registerValidation.formValues(event.currentTarget as HTMLFormElement);
  const fullName = values.fullName?.trim();
  emit("auth", {
    mode: "register",
    values: {
      email: values.registerEmail?.trim() ?? "",
      password: values.registerPassword ?? "",
      ...(fullName ? { fullName } : {}),
    },
  });
}
</script>

<template>
  <div class="auth-grid panel-grid">
    <form
      class="panel auth-form"
      aria-labelledby="auth-login-heading"
      @submit.prevent="signIn"
      @input="loginValidation.onInput"
      @change="loginValidation.onInput"
      @blur.capture="loginValidation.onBlur"
      @invalid.capture="loginValidation.onInvalid"
    >
      <h2 id="auth-login-heading">Вхід</h2>
      <p class="muted">Використовуйте обліковий запис, створений у цій локальній інстанції.</p>

      <div class="field">
        <label for="login-email">Електронна пошта <span aria-hidden="true">*</span></label>
        <span id="login-email-hint" class="hint">Наприклад, demo@finflow.local</span>
        <input
          id="login-email"
          name="loginEmail"
          type="email"
          autocomplete="username"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          inputmode="email"
          required
          :aria-invalid="loginValidation.errors.loginEmail ? 'true' : 'false'"
          :aria-describedby="loginValidation.describedBy('loginEmail', 'login-email-hint')"
          :class="{ 'is-invalid': Boolean(loginValidation.errors.loginEmail) }"
        />
        <p v-if="loginValidation.errors.loginEmail" id="loginEmail-error" class="error-msg">
          {{ loginValidation.errors.loginEmail }}
        </p>
      </div>

      <div class="field">
        <label for="login-password">Пароль <span aria-hidden="true">*</span></label>
        <span id="login-password-hint" class="hint">Пароль вашого облікового запису.</span>
        <input
          id="login-password"
          name="loginPassword"
          :type="showLoginPassword ? 'text' : 'password'"
          autocomplete="current-password"
          required
          :aria-invalid="loginValidation.errors.loginPassword ? 'true' : 'false'"
          :aria-describedby="loginValidation.describedBy('loginPassword', 'login-password-hint')"
          :class="{ 'is-invalid': Boolean(loginValidation.errors.loginPassword) }"
        />
        <p v-if="loginValidation.errors.loginPassword" id="loginPassword-error" class="error-msg">
          {{ loginValidation.errors.loginPassword }}
        </p>
        <button
          type="button"
          class="button ghost compact"
          :aria-pressed="showLoginPassword"
          @click="showLoginPassword = !showLoginPassword"
        >
          {{ showLoginPassword ? "Приховати пароль" : "Показати пароль" }}
        </button>
      </div>

      <button class="button" type="submit" :disabled="busy">Увійти</button>
    </form>

    <form
      class="panel auth-form"
      aria-labelledby="auth-register-heading"
      @submit.prevent="signUp"
      @input="registerValidation.onInput"
      @change="registerValidation.onInput"
      @blur.capture="registerValidation.onBlur"
      @invalid.capture="registerValidation.onInvalid"
    >
      <h2 id="auth-register-heading">Реєстрація</h2>
      <p class="muted">Поля зі зірочкою <span aria-hidden="true">*</span> є обов’язковими.</p>

      <div class="field">
        <label for="register-name">Ім’я</label>
        <span id="register-name-hint" class="hint">Необов’язково, до 120 символів.</span>
        <input
          id="register-name"
          name="fullName"
          type="text"
          autocomplete="name"
          maxlength="120"
          :aria-invalid="registerValidation.errors.fullName ? 'true' : 'false'"
          :aria-describedby="registerValidation.describedBy('fullName', 'register-name-hint')"
          :class="{ 'is-invalid': Boolean(registerValidation.errors.fullName) }"
        />
        <p v-if="registerValidation.errors.fullName" id="fullName-error" class="error-msg">
          {{ registerValidation.errors.fullName }}
        </p>
      </div>

      <div class="field">
        <label for="register-email">Електронна пошта <span aria-hidden="true">*</span></label>
        <span id="register-email-hint" class="hint">Формат: name@example.com</span>
        <input
          id="register-email"
          name="registerEmail"
          type="email"
          autocomplete="username"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          inputmode="email"
          required
          :aria-invalid="registerValidation.errors.registerEmail ? 'true' : 'false'"
          :aria-describedby="registerValidation.describedBy('registerEmail', 'register-email-hint')"
          :class="{ 'is-invalid': Boolean(registerValidation.errors.registerEmail) }"
        />
        <p v-if="registerValidation.errors.registerEmail" id="registerEmail-error" class="error-msg">
          {{ registerValidation.errors.registerEmail }}
        </p>
      </div>

      <div class="field">
        <label for="register-password">Пароль <span aria-hidden="true">*</span></label>
        <span id="register-password-hint" class="hint">Мінімум 12 символів.</span>
        <input
          id="register-password"
          name="registerPassword"
          :type="showRegisterPassword ? 'text' : 'password'"
          autocomplete="new-password"
          minlength="12"
          required
          :aria-invalid="registerValidation.errors.registerPassword ? 'true' : 'false'"
          :aria-describedby="registerValidation.describedBy('registerPassword', 'register-password-hint')"
          :class="{ 'is-invalid': Boolean(registerValidation.errors.registerPassword) }"
        />
        <p
          v-if="registerValidation.errors.registerPassword"
          id="registerPassword-error"
          class="error-msg"
        >
          {{ registerValidation.errors.registerPassword }}
        </p>
        <button
          type="button"
          class="button ghost compact"
          :aria-pressed="showRegisterPassword"
          @click="showRegisterPassword = !showRegisterPassword"
        >
          {{ showRegisterPassword ? "Приховати пароль" : "Показати пароль" }}
        </button>
      </div>

      <button class="button" type="submit" :disabled="busy">Створити обліковий запис</button>
    </form>
  </div>
</template>
