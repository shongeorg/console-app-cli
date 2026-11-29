import { reactive, ref, watch } from "vue";
import type { AuthResult, Organization, User } from "../types";
import {
  getOrganizationId,
  getToken,
  getUser,
  setOrganizationId,
  setToken,
  setUser,
} from "./storage";

export type NoticeTone = "info" | "success" | "error";

const token = ref(getToken());
const user = ref<User | null>(getUser());
const organizations = ref<Organization[]>([]);
const selectedOrgId = ref(getOrganizationId());
const notice = reactive<{ tone: NoticeTone; message: string }>({
  tone: "info",
  message: "Готово до роботи.",
});

watch(token, (value) => setToken(value));
watch(user, (value) => setUser(value));
watch(selectedOrgId, (value) => setOrganizationId(value));

export function notify(message: string, tone: NoticeTone = "info"): void {
  notice.tone = tone;
  notice.message = message;
}

export const session = {
  token,
  user,
  organizations,
  selectedOrgId,
  notice,
  signIn(result: AuthResult): void {
    user.value = result.user;
    token.value = result.accessToken;
  },
  signOut(): void {
    token.value = "";
    user.value = null;
    organizations.value = [];
    selectedOrgId.value = "";
  },
  selectOrganization(id: string): void {
    selectedOrgId.value = id;
  },
};
