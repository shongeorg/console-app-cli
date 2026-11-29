import type { User } from "../types";

const TOKEN_KEY = "finflow.accessToken";
const REFRESH_TOKEN_KEY = "finflow.refreshToken";
const USER_KEY = "finflow.user";
const ORGANIZATION_KEY = "finflow.organizationId";

function read(key: string): string {
  try {
    return globalThis.localStorage?.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string): void {
  try {
    if (value) globalThis.localStorage?.setItem(key, value);
    else globalThis.localStorage?.removeItem(key);
  } catch {
    // Local-only app: storage can be unavailable in private browsing modes.
  }
}

export function getToken(): string {
  return read(TOKEN_KEY);
}

export function setToken(token: string): void {
  write(TOKEN_KEY, token);
}

export function getRefreshToken(): string {
  return read(REFRESH_TOKEN_KEY);
}

export function setRefreshToken(token: string): void {
  write(REFRESH_TOKEN_KEY, token);
}

export function getUser(): User | null {
  const raw = read(USER_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "id" in parsed && "email" in parsed) {
      return parsed as User;
    }
  } catch {
    // Ignore corrupted local state.
  }
  return null;
}

export function setUser(user: User | null): void {
  write(USER_KEY, user ? JSON.stringify(user) : "");
}

export function getOrganizationId(): string {
  return read(ORGANIZATION_KEY);
}

export function setOrganizationId(id: string): void {
  write(ORGANIZATION_KEY, id);
}
