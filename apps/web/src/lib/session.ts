import { reactive, ref, watch } from "vue";
import type { AuthResult, AuthTokens, Organization, User } from "../types";
import {
  getOrganizationId,
  getRefreshToken,
  getToken,
  getUser,
  setOrganizationId,
  setRefreshToken,
  setToken,
  setUser,
} from "./storage";

export type NoticeTone = "info" | "success" | "error";

const token = ref(getToken());
const refreshToken = ref(getRefreshToken());
const user = ref<User | null>(getUser());
const organizations = ref<Organization[]>([]);
const selectedOrgId = ref(getOrganizationId());
const notice = reactive<{ tone: NoticeTone; message: string }>({
  tone: "info",
  message: "Готово до роботи.",
});

watch(token, (value) => setToken(value), { flush: "sync" });
watch(refreshToken, (value) => setRefreshToken(value), { flush: "sync" });
watch(user, (value) => setUser(value));
watch(selectedOrgId, (value) => setOrganizationId(value));

export function notify(message: string, tone: NoticeTone = "info"): void {
  notice.tone = tone;
  notice.message = message;
}

export const session = {
  token,
  refreshToken,
  user,
  organizations,
  selectedOrgId,
  notice,
  applyTokens(tokens: AuthTokens): void {
    token.value = tokens.accessToken;
    refreshToken.value = tokens.refreshToken;
  },
  signIn(result: AuthResult): void {
    session.applyTokens(result);
    user.value = result.user ?? null;
  },
  setUser(value: User | null): void {
    user.value = value;
  },
  signOut(): void {
    token.value = "";
    refreshToken.value = "";
    user.value = null;
    organizations.value = [];
    selectedOrgId.value = "";
  },
  selectOrganization(id: string): void {
    selectedOrgId.value = id;
  },
};
