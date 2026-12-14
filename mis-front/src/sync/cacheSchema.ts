const CACHE_SCHEMA_KEY = "mis_cache_schema_version";
const CACHE_SCHEMA_VERSION = "2026-08-08-v5";

const RUNTIME_CACHE_PREFIXES = ["api-get", "pages", "rsc", "static-assets"];

let ensured = false;

async function clearRuntimeCacheBuckets(): Promise<void> {
  if (typeof window === "undefined") return;
  if (!("caches" in window)) return;

  try {
    const names = await caches.keys();
    const staleRuntimeCaches = names.filter((name) =>
      RUNTIME_CACHE_PREFIXES.some((prefix) => name === prefix || name.startsWith(`${prefix}-`))
    );
    await Promise.all(staleRuntimeCaches.map((name) => caches.delete(name)));
  } catch {
    // Cursor reset remains the critical fallback if Cache Storage is unavailable.
  }
}

function clearSyncMetadata(): void {
  const keys = Array.from({ length: window.localStorage.length }, (_, index) =>
    window.localStorage.key(index)
  ).filter((key): key is string => Boolean(key));

  for (const key of keys) {
    if (/_sync_cursor(?:_v\d+)?$/.test(key) || /_last_cleanup_ms$/.test(key)) {
      window.localStorage.removeItem(key);
    }
  }
}

export async function ensureCacheSchemaCompatibility(): Promise<void> {
  if (ensured || typeof window === "undefined") return;
  ensured = true;

  const current = window.localStorage.getItem(CACHE_SCHEMA_KEY);
  if (current === CACHE_SCHEMA_VERSION) return;

  clearSyncMetadata();
  await clearRuntimeCacheBuckets();
  window.localStorage.setItem(CACHE_SCHEMA_KEY, CACHE_SCHEMA_VERSION);
}
