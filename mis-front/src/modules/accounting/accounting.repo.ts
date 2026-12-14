import { db, ensureLocalDatabaseOpen, type AccountingDraftRow } from "@/db/localDB";
import { api, isOfflineSessionToken, getStoredAuthToken, isSystemResetInProgress } from "@/lib/api";
import { ensureSystemResetEpoch } from "@/modules/system-reset/system-reset";

export type AccountingRow = Record<string, unknown> & { id?: number; uuid?: string };
export type AccountingReport = {
  from: string; to: string; currency: string; generated_at: string;
  summary: Record<string, string>;
  trial_balance: AccountingRow[]; ledger: AccountingRow[];
  cash_flows?: { totals: Record<string, string>; rows: AccountingRow[] };
  aging?: { customers: AccountingRow[]; suppliers: AccountingRow[] };
};
export type AccountingWorkspace = {
  generated_at: string;
  report?: AccountingReport;
  ledger_accounts?: AccountingRow[];
  entries?: AccountingRow[];
  periods?: AccountingRow[];
  budgets?: AccountingRow[];
  project_costs?: AccountingRow[];
  accounts?: AccountingRow[];
  reconciliations?: AccountingRow[];
  operations?: AccountingRow[];
  expense_requests?: AccountingRow[];
  apartments?: AccountingRow[];
  sales?: AccountingRow[];
  contracts?: AccountingRow[];
  expenses_register?: AccountingRow[];
  statement_lines?: AccountingRow[];
  cash_transactions?: AccountingRow[];
  project_profitability?: AccountingRow[];
  materials?: AccountingRow[];
  warehouses?: AccountingRow[];
  orders: AccountingRow[];
  invoices: AccountingRow[];
  payments: AccountingRow[];
  purchase_requests: AccountingRow[];
  vendors: AccountingRow[];
  projects: AccountingRow[];
  townships: AccountingRow[];
};
export type AccountingFilter = { from: string; to: string; project_id?: string };

export function accountingOwner(): string {
  if (typeof window === "undefined") return "";
  try {
    const user = JSON.parse(localStorage.getItem("user") || "null");
    return user ? String(user.uuid || user.id) : "";
  } catch { return ""; }
}

function snapshotKey(filters: AccountingFilter): string {
  return `accounting:${accountingOwner()}:${filters.from}:${filters.to}:${filters.project_id || "all"}`;
}

function assertAccountingOwner(owner: string): void {
  if (!owner || owner !== accountingOwner()) throw new Error("The signed-in user changed. Please reopen the page.");
}

export async function cachedAccounting(filters: AccountingFilter): Promise<AccountingWorkspace | null> {
  await ensureLocalDatabaseOpen();
  const row = await db.api_cache.get(snapshotKey(filters));
  return row && Date.now() - row.updated_at < row.ttl_seconds * 1000 ? row.data as AccountingWorkspace : null;
}

export async function loadAccounting(filters: AccountingFilter): Promise<AccountingWorkspace> {
  if (!accountingOwner()) throw new Error("Sign in before opening accounting.");
  const owner = accountingOwner();
  const key = snapshotKey(filters);
  const { data } = await api.get<{ data: AccountingWorkspace }>("/api/accounting/workspace", { params: { ...filters, project_id: filters.project_id || undefined }, timeout: 20000 });
  if (owner !== accountingOwner()) throw new Error("The signed-in user changed. Please reopen the page.");
  await ensureLocalDatabaseOpen();
  await db.api_cache.put({ key, data: data.data, updated_at: Date.now(), ttl_seconds: 365 * 86400 });
  return data.data;
}

export function accountingError(error: unknown): string {
  const data = (error as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } }).response?.data;
  const first = data?.errors && Object.values(data.errors).flat()[0];
  return first || data?.message || (error instanceof Error ? error.message : "Unable to save. Please try again.");
}

function changed(): void {
  window.dispatchEvent(new Event("accounting:changed"));
  window.dispatchEvent(new Event("sync:queue:status"));
}

export async function accountingDrafts(): Promise<AccountingDraftRow[]> {
  await ensureLocalDatabaseOpen();
  return db.accounting_drafts.where("owner").equals(accountingOwner()).sortBy("created_at");
}

export async function discardAccountingDraft(uuid: string): Promise<void> {
  const draft = await db.accounting_drafts.get(uuid);
  if (draft?.owner === accountingOwner()) await db.accounting_drafts.delete(uuid);
  changed();
}

let syncPromise: Promise<number> | null = null;
export function syncAccountingDrafts(): Promise<number> {
  if (syncPromise) return syncPromise;
  syncPromise = pushDrafts().finally(() => { syncPromise = null; });
  return syncPromise;
}

async function pushDrafts(): Promise<number> {
  if (typeof navigator === "undefined" || !navigator.onLine || isOfflineSessionToken(getStoredAuthToken()) || !getStoredAuthToken() || !accountingOwner() || isSystemResetInProgress()) return 0;
  if (!(await ensureSystemResetEpoch())) return 0;
  const owner = accountingOwner();
  let synced = 0;
  let failed = false;
  for (const row of await accountingDrafts()) {
    if (!navigator.onLine || owner !== accountingOwner() || isSystemResetInProgress()) break;
    try {
      await uploadAccountingEvidence(row.payload, owner);
      assertAccountingOwner(owner);
      await api.post(`/api/accounting/${row.path}`, row.payload, { timeout: 20000 });
      const latest = await db.accounting_drafts.get(row.uuid);
      if (latest?.created_at === row.created_at && JSON.stringify(latest.payload) === JSON.stringify(row.payload)) await db.accounting_drafts.delete(row.uuid);
      synced++;
    } catch (error) {
      failed = true;
      const status = (error as { response?: { status?: number } }).response?.status;
      await db.accounting_drafts.update(row.uuid, { last_error: accountingError(error), last_error_status: status ?? 0, last_attempt_at: Date.now() });
      if (!status || status === 401) break;
    }
  }
  if (synced || failed) changed();
  return synced;
}

export async function saveAccountingDraft(path: string, payload: Record<string, unknown>): Promise<{ queued: boolean; error?: string }> {
  if (isSystemResetInProgress()) throw new Error("A system reset is running. Please wait.");
  const owner = accountingOwner();
  if (!owner) throw new Error("Sign in before saving a draft.");
  await ensureLocalDatabaseOpen();
  assertAccountingOwner(owner);
  const uuid = String(payload.uuid || crypto.randomUUID());
  await db.accounting_drafts.put({ uuid, owner, path, payload: { ...payload, uuid }, created_at: Date.now() });
  changed();
  if (!navigator.onLine) return { queued: true };
  await syncAccountingDrafts();
  const remaining = await db.accounting_drafts.get(uuid);
  // Connectivity/authentication failures do not undo a successful local save.
  const status = remaining?.last_error_status ?? 0;
  const needsCorrection = status >= 400 && status < 500 && ![401, 408, 429].includes(status);
  return { queued: Boolean(remaining), error: needsCorrection ? remaining?.last_error ?? undefined : undefined };
}

export async function accountingAction(path: string, payload: Record<string, unknown> = {}, method: "post" | "delete" = "post"): Promise<void> {
  const owner = accountingOwner();
  if (!navigator.onLine || isOfflineSessionToken(getStoredAuthToken())) throw new Error("This action requires an online session. Drafts remain available offline.");
  if (!(await ensureSystemResetEpoch())) throw new Error("System reset is in progress. Please wait.");
  await uploadAccountingEvidence(payload, owner);
  assertAccountingOwner(owner);
  await api.request({ url: `/api/accounting/${path}`, method, data: payload, timeout: 20000 });
  changed();
}

type EvidenceCache = { blob: Blob; name: string; uploaded?: boolean };
const evidenceKey = (uuid: string, owner = accountingOwner()) => `accounting-evidence:${owner}:${uuid}`;

export async function cacheAccountingEvidence(file: File): Promise<string> {
  const owner = accountingOwner();
  if (!owner) throw new Error("Sign in before attaching documents.");
  if (file.size > 20 * 1024 * 1024) throw new Error("Supporting documents must not exceed 20 MB.");
  await ensureLocalDatabaseOpen();
  assertAccountingOwner(owner);
  const uuid = crypto.randomUUID();
  await db.api_cache.put({ key: evidenceKey(uuid, owner), data: { blob: file, name: file.name } satisfies EvidenceCache, updated_at: Date.now(), ttl_seconds: 365 * 86400 });
  return uuid;
}

export async function uploadAccountingEvidence(payload: Record<string, unknown>, owner = accountingOwner()): Promise<void> {
  assertAccountingOwner(owner);
  const uuids = [...new Set([...(payload.evidence_uuid ? [String(payload.evidence_uuid)] : []), ...(Array.isArray(payload.evidence_uuids) ? payload.evidence_uuids.map(String) : [])])];
  for (const uuid of uuids) {
    const key = evidenceKey(uuid, owner);
    const cached = await db.api_cache.get(key);
    assertAccountingOwner(owner);
    const file = cached?.data as EvidenceCache | undefined;
    if (!file || file.uploaded) continue;
    const form = new FormData();
    form.append("uuid", uuid);
    form.append("file", file.blob, file.name);
    await api.post("/api/accounting/evidence", form, { timeout: 60000 });
    assertAccountingOwner(owner);
    await db.api_cache.update(key, { data: { ...file, uploaded: true }, updated_at: Date.now() });
  }
}

export async function downloadAccountingEvidence(uuid: string): Promise<void> {
  const owner = accountingOwner();
  await ensureLocalDatabaseOpen();
  assertAccountingOwner(owner);
  const key = evidenceKey(uuid, owner);
  let file = (await db.api_cache.get(key))?.data as EvidenceCache | undefined;
  if (!file) {
    const response = await api.get(`/api/accounting/evidence/${uuid}`, { responseType: "blob" });
    assertAccountingOwner(owner);
    const disposition = String(response.headers["content-disposition"] || "");
    let name = disposition.match(/filename="([^"]+)"/)?.[1] || disposition.match(/filename=([^;\s]+)/)?.[1] || "supporting-document";
    const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    if (encodedName) { try { name = decodeURIComponent(encodedName); } catch { /* Keep the plain filename if encoding is invalid. */ } }
    file = { blob: response.data as Blob, name, uploaded: true };
    await db.api_cache.put({ key, data: file, updated_at: Date.now(), ttl_seconds: 365 * 86400 });
  }
  assertAccountingOwner(owner);
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement("a");
  link.href = url; link.download = file.name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
