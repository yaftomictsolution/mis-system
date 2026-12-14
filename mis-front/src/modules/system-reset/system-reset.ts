import { db, ensureLocalDatabaseOpen } from "@/db/localDB";
import { api, setSystemResetInProgress } from "@/lib/api";

const SYSTEM_DATA_EPOCH_KEY = "mis_system_data_epoch";
const SYSTEM_RESET_QUERY_KEY = "reset_epoch";

export type SystemResetPreview = {
  confirmation_text: string;
  countdown_seconds: number;
  preserved_tables: string[];
  tables_to_clear: number;
  records_to_clear: number;
  files_to_clear: number;
  non_empty_tables: Record<string, number>;
  backup_created: false;
};

export type PreparedSystemReset = {
  run_id: string;
  status_token: string;
  not_before: string;
  expires_at: string;
  countdown_seconds: number;
};

export type SystemResetProgress = {
  run_id: string;
  status: "prepared" | "running" | "completed" | "failed";
  phase: string;
  progress: number;
  message: string;
  current_item: string | null;
  completed_items: number;
  total_items: number;
  prepared_at: string;
  not_before: string;
  expires_at: string;
  started_at: string | null;
  completed_at: string | null;
  epoch: string | null;
  error: string | null;
};

type SystemResetState = {
  epoch: string;
  reset_at: string | null;
  reset_active: boolean;
};

let epochCheckPromise: Promise<boolean> | null = null;

function apiErrorMessage(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { message?: unknown; errors?: unknown } } }).response?.data;
  if (typeof data?.message === "string" && data.message.trim()) return data.message;

  if (data?.errors && typeof data.errors === "object") {
    for (const value of Object.values(data.errors)) {
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    }
  }

  return error instanceof Error && error.message ? error.message : fallback;
}

export async function systemResetPreview(): Promise<SystemResetPreview> {
  try {
    const response = await api.get<{ data: SystemResetPreview }>("/api/settings/system-reset/preview", {
      headers: { "Cache-Control": "no-cache" },
    });
    return response.data.data;
  } catch (error) {
    throw new Error(apiErrorMessage(error, "Unable to prepare the system reset preview."));
  }
}

export async function systemResetPrepare(input: {
  currentPassword: string;
  confirmation: string;
}): Promise<PreparedSystemReset> {
  try {
    const response = await api.post<{ data: PreparedSystemReset }>("/api/settings/system-reset/prepare", {
      current_password: input.currentPassword,
      confirmation: input.confirmation,
    });
    return response.data.data;
  } catch (error) {
    throw new Error(apiErrorMessage(error, "Unable to confirm the system reset."));
  }
}

export async function systemResetExecute(prepared: PreparedSystemReset): Promise<SystemResetProgress> {
  setSystemResetInProgress(true);

  try {
    const response = await api.post<{ data: SystemResetProgress }>(
      `/api/settings/system-reset/${encodeURIComponent(prepared.run_id)}/execute`,
      { status_token: prepared.status_token },
      { timeout: 0 },
    );
    return response.data.data;
  } catch (error) {
    throw new Error(apiErrorMessage(error, "The full system reset failed."));
  }
}

export function releaseSystemResetAuthGuard(): void {
  setSystemResetInProgress(false);
}

export async function systemResetStatus(prepared: PreparedSystemReset): Promise<SystemResetProgress> {
  try {
    const response = await api.get<{ data: SystemResetProgress }>(
      `/api/system-reset/status/${encodeURIComponent(prepared.run_id)}`,
      {
        headers: {
          "Cache-Control": "no-cache",
          "X-Reset-Status-Token": prepared.status_token,
        },
      },
    );
    return response.data.data;
  } catch (error) {
    throw new Error(apiErrorMessage(error, "Unable to read reset progress."));
  }
}

function consumeEpochFromResetUrl(): string | null {
  if (typeof window === "undefined") return null;

  const url = new URL(window.location.href);
  const epoch = String(url.searchParams.get(SYSTEM_RESET_QUERY_KEY) ?? "").trim();
  if (!epoch) return null;

  window.localStorage.setItem(SYSTEM_DATA_EPOCH_KEY, epoch);
  url.searchParams.delete(SYSTEM_RESET_QUERY_KEY);
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  return epoch;
}

async function fetchSystemResetState(): Promise<SystemResetState> {
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  let response: Response;

  try {
    response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/system-reset/state`, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json", "Cache-Control": "no-cache" },
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new Error(`Reset state request failed with ${response.status}.`);
  }

  const payload = (await response.json()) as { data?: Partial<SystemResetState> };
  const state = payload.data ?? {};
  return {
    epoch: String(state.epoch ?? "").trim(),
    reset_at: typeof state.reset_at === "string" ? state.reset_at : null,
    reset_active: Boolean(state.reset_active),
  };
}

async function deleteEveryIndexedDatabase(): Promise<void> {
  if (typeof indexedDB === "undefined") return;

  try {
    db.close();
    await db.delete();
  } catch {
    // Continue with browser-level enumeration below.
  }

  const factory = indexedDB as IDBFactory & {
    databases?: () => Promise<Array<{ name?: string | null }>>;
  };

  if (typeof factory.databases !== "function") return;

  try {
    const databases = await factory.databases();
    await Promise.all(
      databases
        .map((item) => String(item.name ?? "").trim())
        .filter(Boolean)
        .map(
          (name) =>
            new Promise<void>((resolve) => {
              const request = indexedDB.deleteDatabase(name);
              request.onsuccess = () => resolve();
              request.onerror = () => resolve();
              request.onblocked = () => resolve();
            }),
        ),
    );
  } catch {
    // The known MIS Dexie database was already deleted above.
  }

  // db.delete() closes the exported Dexie singleton. Recreate the empty
  // database before any bootstrap or repository work can use that instance.
  await ensureLocalDatabaseOpen();
}

async function deleteEveryCacheBucket(): Promise<void> {
  if (!("caches" in window)) return;
  try {
    const names = await window.caches.keys();
    await Promise.all(names.map((name) => window.caches.delete(name)));
  } catch {
    // Continue with the remaining local purge operations.
  }
}

async function unregisterEveryServiceWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch {
    // The app still clears Cache Storage and IndexedDB even if unregister fails.
  }
}

function clearAccessibleCookies(): void {
  const cookies = document.cookie.split(";");
  for (const cookie of cookies) {
    const name = cookie.split("=")[0]?.trim();
    if (!name) continue;
    document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`;
  }
}

export async function purgeBrowserApplicationData(epoch: string): Promise<never> {
  if (typeof window === "undefined") {
    throw new Error("Browser storage is unavailable.");
  }

  window.dispatchEvent(new CustomEvent("system-reset:purging"));

  await Promise.allSettled([
    deleteEveryIndexedDatabase(),
    deleteEveryCacheBucket(),
    unregisterEveryServiceWorker(),
  ]);

  window.localStorage.clear();
  window.sessionStorage.clear();
  clearAccessibleCookies();

  // Keep only the server epoch marker after the destructive browser purge. A
  // Clear-Site-Data response can be applied asynchronously by Chromium and
  // erase a marker written immediately afterward, causing an endless purge
  // loop that repeatedly closes Dexie on every page.
  window.localStorage.setItem(SYSTEM_DATA_EPOCH_KEY, epoch);

  const target = "/login?reset=1";
  window.location.replace(target);

  return await new Promise<never>(() => undefined);
}

export function ensureSystemResetEpoch(): Promise<boolean> {
  if (typeof window === "undefined" || !navigator.onLine) return Promise.resolve(true);
  if (epochCheckPromise) return epochCheckPromise;

  epochCheckPromise = (async () => {
    const epochFromUrl = consumeEpochFromResetUrl();
    let state: SystemResetState;

    try {
      state = await fetchSystemResetState();
    } catch {
      // Network or deployment transitions must not prevent normal online login.
      return true;
    }

    if (!state.epoch) return true;
    if (state.reset_active) {
      window.setTimeout(() => window.location.reload(), 1500);
      return false;
    }

    const localEpoch = epochFromUrl || window.localStorage.getItem(SYSTEM_DATA_EPOCH_KEY);
    if (!localEpoch && !state.reset_at) {
      window.localStorage.setItem(SYSTEM_DATA_EPOCH_KEY, state.epoch);
      return true;
    }

    if (localEpoch === state.epoch) return true;

    try {
      await purgeBrowserApplicationData(state.epoch);
    } catch (error) {
      console.error("Unable to purge stale browser data after a system reset.", error);
    }
    return false;
  })().finally(() => {
    epochCheckPromise = null;
  });

  return epochCheckPromise;
}
