type CacheEntry<T> = { value: T; expiresAt: number; generation: number };

const TTL_MS = 2_000;
const entries = new Map<string, CacheEntry<unknown>>();
let generation = 0;

/** Short-lived cache only: every read can fall through to PostgreSQL. */
export async function withCache<T>(key: string, load: () => Promise<T>): Promise<T> {
  const cached = entries.get(key) as CacheEntry<T> | undefined;
  if (cached && cached.generation === generation && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const value = await load();
  entries.set(key, { value, expiresAt: Date.now() + TTL_MS, generation });
  if (entries.size > 500) {
    for (const [entryKey, entry] of entries) {
      if (entry.expiresAt <= Date.now() || entry.generation !== generation)
        entries.delete(entryKey);
    }
  }
  return value;
}

export function invalidateCache(): void {
  generation += 1;
  entries.clear();
}

export function cacheKey(action: string, organizationIds: readonly string[], extra = ""): string {
  return `${action}|${[...organizationIds].sort().join(",")}|${extra}`;
}
