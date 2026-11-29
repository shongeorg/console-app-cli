import { reactive } from "vue";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Messages = Record<string, string>;

function isField(value: EventTarget | null): value is Field {
  return (
    value instanceof HTMLInputElement ||
    value instanceof HTMLSelectElement ||
    value instanceof HTMLTextAreaElement
  );
}

function keyOf(field: Field): string {
  return field.name || field.id;
}

function labelOf(field: Field): string {
  const text = field.labels?.[0]?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return text.replace(/\*$/, "").trim() || field.name || "це поле";
}

/**
 * Native constraints stay authoritative. Errors are only shown after a field
 * has been edited and left, or after a submit attempt; typing clears them.
 */
export function useFormValidation(messages: Messages) {
  const errors = reactive<Record<string, string>>({});
  const edited = new Set<string>();

  function validate(field: Field): void {
    const key = keyOf(field);
    if (!key) return;
    const validity = field.validity;
    let message = "";

    if (validity.valueMissing) {
      message = `Заповніть поле «${labelOf(field)}».`;
    } else if (!validity.valid) {
      message = messages[key] ?? `Перевірте значення поля «${labelOf(field)}».`;
    }

    if (message) errors[key] = message;
    else delete errors[key];
  }

  function onInput(event: Event): void {
    if (!isField(event.target)) return;
    const key = keyOf(event.target);
    if (!key) return;
    edited.add(key);
    if (errors[key]) delete errors[key];
  }

  function onBlur(event: Event): void {
    if (!isField(event.target)) return;
    const key = keyOf(event.target);
    if (!key || !edited.has(key)) return;
    validate(event.target);
  }

  function onInvalid(event: Event): void {
    if (!isField(event.target)) return;
    edited.add(keyOf(event.target));
    validate(event.target);
  }

  function describedBy(key: string, hintId?: string): string | undefined {
    const ids = [hintId, errors[key] ? `${key}-error` : undefined].filter((id): id is string =>
      Boolean(id),
    );
    return ids.length ? ids.join(" ") : undefined;
  }

  function reset(): void {
    for (const key of Object.keys(errors)) delete errors[key];
    edited.clear();
  }

  function formValues(form: HTMLFormElement): Record<string, string> {
    const values: Record<string, string> = {};
    for (const [key, value] of new FormData(form)) {
      values[key] = typeof value === "string" ? value : "";
    }
    return values;
  }

  return { errors, onInput, onBlur, onInvalid, describedBy, reset, formValues };
}
