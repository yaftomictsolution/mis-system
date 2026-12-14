"use client";

import {
  db,
  type AccountRow,
  type AccountTransactionRow,
  type ExpenseCategoryRow,
  type ExpenseRow,
  type OfflineFileAttachmentRow,
  type ReceivablePayableRow,
} from "@/db/localDB";
import { api } from "@/lib/api";
import { emitAppEvent } from "@/lib/appEvents";
import { normalizeCurrency, roundMoney, type SupportedCurrency } from "@/lib/currency";
import { enqueueSync } from "@/sync/queue";
import { cacheAccountingEvidence, uploadAccountingEvidence } from "@/modules/accounting/accounting.repo";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 200;
const CHANGE_EVENT = "finance-ops:changed";
const EXPENSE_CATEGORY_ENTITY = "expense_categories";
const EXPENSE_ENTITY = "expenses";
const RECEIVABLE_PAYABLE_ENTITY = "receivable_payables";
const EXPENSE_CATEGORY_INITIALIZED_KEY = "expense_categories_initialized_v2";
const EXPENSE_MIGRATED_KEY = "expenses_server_migrated_v1";
const RECEIVABLE_PAYABLE_MIGRATED_KEY = "receivable_payables_server_migrated_v1";
const PULL_PAGE_SIZE = 200;

const DEFAULT_EXPENSE_CATEGORIES = [
  { uuid: "00000000-0000-4000-8000-000000000101", name: "Salaries", description: "Recurring employee salary and wage expenses." },
  { uuid: "00000000-0000-4000-8000-000000000102", name: "Office Rent", description: "Monthly or periodic office and branch rent payments." },
  { uuid: "00000000-0000-4000-8000-000000000103", name: "Electricity", description: "Utility payments related to electrical service." },
  { uuid: "00000000-0000-4000-8000-000000000104", name: "Internet", description: "Internet, connectivity, and communication subscriptions." },
  { uuid: "00000000-0000-4000-8000-000000000105", name: "Transportation", description: "Transport, fuel, and movement-related operating costs." },
  { uuid: "00000000-0000-4000-8000-000000000106", name: "Equipment Purchase", description: "Tools, devices, furniture, and office equipment purchases." },
  { uuid: "00000000-0000-4000-8000-000000000107", name: "Other Expenses", description: "Any valid operating expense outside the standard categories." },
] as const;

type Obj = Record<string, unknown>;

export type FinanceLocalPage<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
};

export type FinanceLocalQuery = {
  page?: number;
  pageSize?: number;
  q?: string;
};

export type ExpenseCategoryInput = {
  name: string;
  description?: string | null;
  is_active?: boolean;
  ledger_account_code?: string | null;
};

export type ExpenseInput = {
  expense_date: number | string;
  amount: number;
  currency_code?: SupportedCurrency | string | null;
  account_id?: number | null;
  account_uuid?: string | null;
  expense_category_uuid?: string | null;
  expense_category_name?: string | null;
  expense_description?: string | null;
  money_recipient: string;
  payment_status?: string | null;
  attachments?: File[] | null;
};

export type ReceivablePayableInput = {
  entry_type: "receivable" | "payable";
  person_company_name: string;
  amount: number;
  currency_code?: SupportedCurrency | string | null;
  due_date: number | string;
  payment_status: string;
  notes?: string | null;
};

function nowTs(): number {
  return Date.now();
}

const isOnline = (): boolean => typeof navigator !== "undefined" && navigator.onLine;
const asObj = (value: unknown): Obj => (typeof value === "object" && value !== null ? (value as Obj) : {});

function normalizeCategoryName(value: unknown): string {
  return trimText(value, 120).replace(/\s+/g, " ");
}

function categoryNameKey(value: unknown): string {
  return normalizeCategoryName(value).toLocaleLowerCase("en-US");
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function clampPageSize(value?: number): number {
  const parsed = Number(value ?? DEFAULT_PAGE_SIZE);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(parsed)));
}

function clampPage(value?: number): number {
  const parsed = Number(value ?? 1);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return Math.max(1, Math.trunc(parsed));
}

function trimText(value: unknown, max = 255): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function trimOrNull(value: unknown, max = 5000): string | null {
  const normalized = trimText(value, max);
  return normalized || null;
}

function toMoney(value: unknown): number {
  return roundMoney(Number(value ?? 0));
}

function toTimestamp(value: unknown, fallback = nowTs()): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeStatus(value: unknown, fallback = "pending"): string {
  const normalized = String(value ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  return normalized || fallback;
}

function matchesSearch(values: unknown[], query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return values.some((value) => String(value ?? "").toLowerCase().includes(normalized));
}

function paginate<T>(rows: T[], query: FinanceLocalQuery): FinanceLocalPage<T> {
  const page = clampPage(query.page);
  const pageSize = clampPageSize(query.pageSize);
  const total = rows.length;
  const start = (page - 1) * pageSize;
  const items = rows.slice(start, start + pageSize);

  return {
    items,
    page,
    pageSize,
    total,
    hasMore: start + pageSize < total,
  };
}

function attachmentFromFile(file: File): OfflineFileAttachmentRow {
  return {
    id: makeUuid(),
    file_name: trimText(file.name, 255) || "attachment",
    file_type: trimText(file.type, 120) || "application/octet-stream",
    file_size: Number(file.size || 0),
    file_blob: file,
    created_at: nowTs(),
  };
}

function buildSequenceNumber(prefix: string, existingNumbers: Set<string>): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const suffix = Math.floor(1000 + Math.random() * 9000);
    const candidate = `${prefix}-${stamp}-${suffix}`;
    if (!existingNumbers.has(candidate)) {
      return candidate;
    }
  }
  return `${prefix}-${stamp}-${Date.now().toString().slice(-6)}`;
}

function sanitizeExpenseCategory(input: unknown): ExpenseCategoryRow {
  const record = asObj(input);
  return {
    uuid: trimText(record.uuid, 100),
    name: normalizeCategoryName(record.name),
    description: trimOrNull(record.description, 2000),
    is_active: record.is_active !== false && Number(record.is_active ?? 1) !== 0,
    ledger_account_code: trimOrNull(record.ledger_account_code, 8),
    created_at: toTimestamp(record.created_at ?? record.updated_at),
    updated_at: toTimestamp(record.updated_at ?? record.created_at),
  };
}

function sanitizeExpense(input: unknown): ExpenseRow {
  const record = asObj(input);
  return {
    approval_status: trimText(record.approval_status, 30) || (record.account_transaction_uuid ? "legacy" : "pending"),
    evidence_uuids: Array.isArray(record.evidence_uuids) ? record.evidence_uuids.map(String) : [],
    evidence_files: Array.isArray(record.evidence_files) ? record.evidence_files : [],
    rejection_reason: trimOrNull(record.rejection_reason, 2000),
    uuid: trimText(record.uuid, 100),
    expense_number: trimText(record.expense_number, 120),
    expense_date: toTimestamp(record.expense_date),
    amount: toMoney(record.amount),
    currency_code: normalizeCurrency(record.currency_code ?? "USD"),
    account_id: Number(record.account_id) > 0 ? Math.trunc(Number(record.account_id)) : null,
    account_uuid: trimOrNull(record.account_uuid, 100),
    account_name: trimOrNull(record.account_name, 255),
    account_currency: trimOrNull(record.account_currency, 10),
    account_transaction_uuid: trimOrNull(record.account_transaction_uuid, 100),
    payment_currency_code: trimOrNull(record.payment_currency_code, 10),
    exchange_rate_snapshot:
      record.exchange_rate_snapshot === null || record.exchange_rate_snapshot === undefined
        ? null
        : Number(record.exchange_rate_snapshot),
    account_amount:
      record.account_amount === null || record.account_amount === undefined
        ? null
        : toMoney(record.account_amount),
    expense_category_uuid: trimOrNull(record.expense_category_uuid, 100),
    expense_category_name: trimOrNull(record.expense_category_name, 160),
    expense_description: trimOrNull(record.expense_description, 5000),
    money_recipient: trimText(record.money_recipient, 255),
    payment_status: normalizeStatus(record.payment_status, "recorded"),
    attachments: Array.isArray(record.attachments)
      ? record.attachments.map((item) => {
          const attachment = asObj(item);
          return {
            id: trimText(attachment.id, 100),
            file_name: trimText(attachment.file_name, 255),
            file_type: trimText(attachment.file_type, 120),
            file_size: Number(attachment.file_size || 0),
            file_blob: attachment.file_blob as Blob,
            created_at: Number(attachment.created_at ?? nowTs()),
          };
        })
      : [],
    created_at: toTimestamp(record.created_at ?? record.updated_at),
    updated_at: toTimestamp(record.updated_at ?? record.created_at),
  };
}

function sanitizeReceivablePayable(input: unknown): ReceivablePayableRow {
  const record = asObj(input);
  return {
    uuid: trimText(record.uuid, 100),
    entry_number: trimText(record.entry_number, 120),
    entry_type: record.entry_type === "receivable" ? "receivable" : "payable",
    person_company_name: trimText(record.person_company_name, 255),
    amount: toMoney(record.amount),
    currency_code: normalizeCurrency(record.currency_code ?? "USD"),
    due_date: toTimestamp(record.due_date),
    payment_status: normalizeStatus(record.payment_status, "pending"),
    notes: trimOrNull(record.notes, 5000),
    created_at: toTimestamp(record.created_at ?? record.updated_at),
    updated_at: toTimestamp(record.updated_at ?? record.created_at),
  };
}

function dateOnly(value: unknown): string {
  return new Date(toTimestamp(value)).toISOString().slice(0, 10);
}

function expensePayload(input: ExpenseRow): Obj {
  return {
    expense_number: trimText(input.expense_number, 120),
    expense_date: dateOnly(input.expense_date),
    amount: toMoney(input.amount),
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    account_id: Number(input.account_id ?? 0) || null,
    account_uuid: trimOrNull(input.account_uuid, 100),
    expense_category_uuid: trimOrNull(input.expense_category_uuid, 100),
    expense_category_name: trimOrNull(input.expense_category_name, 160),
    expense_description: trimOrNull(input.expense_description, 5000),
    money_recipient: trimText(input.money_recipient, 255),
    payment_status: normalizeStatus(input.payment_status, "recorded"),
    ...(input.evidence_uuids?.length ? { evidence_uuids: input.evidence_uuids } : {}),
  };
}

function receivablePayablePayload(input: ReceivablePayableRow): Obj {
  return {
    entry_number: trimText(input.entry_number, 120),
    entry_type: input.entry_type,
    person_company_name: trimText(input.person_company_name, 255),
    amount: toMoney(input.amount),
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    due_date: dateOnly(input.due_date),
    payment_status: normalizeStatus(input.payment_status, "pending"),
    notes: trimOrNull(input.notes, 5000),
  };
}

function categoryPayload(input: ExpenseCategoryRow | ExpenseCategoryInput): Obj {
  return {
    name: normalizeCategoryName(input.name),
    description: trimOrNull(input.description, 2000),
    is_active: input.is_active !== false,
    ...(input.ledger_account_code ? { ledger_account_code: input.ledger_account_code } : {}),
  };
}

function parseCategoryPayload(payload: unknown): { list: Obj[]; hasMore: boolean } {
  const root = asObj(payload);
  const data = root.data;
  const meta = asObj(root.meta);
  if (Array.isArray(data)) {
    return { list: data.map(asObj), hasMore: Boolean(meta.has_more) };
  }
  const paged = asObj(data);
  if (Array.isArray(paged.data)) {
    return {
      list: paged.data.map(asObj),
      hasMore: Number(paged.current_page ?? 1) < Number(paged.last_page ?? 1),
    };
  }
  return { list: [], hasMore: false };
}

function isDeletedCategory(input: unknown): boolean {
  const deletedAt = asObj(input).deleted_at;
  return deletedAt !== null && deletedAt !== undefined && String(deletedAt).trim() !== "";
}

function getApiStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } }).response?.status;
}

function getApiErrorMessage(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown; errors?: unknown } } }).response?.data;
  if (typeof data?.message === "string" && data.message.trim()) return data.message;
  if (data?.errors && typeof data.errors === "object") {
    for (const value of Object.values(data.errors)) {
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    }
  }
  return "The finance record could not be validated by the server.";
}

function isClientRejection(status?: number): boolean {
  return status !== undefined && status >= 400 && status < 500;
}

function isDeletedFinanceRecord(input: unknown): boolean {
  const deletedAt = asObj(input).deleted_at;
  return deletedAt !== null && deletedAt !== undefined && String(deletedAt).trim() !== "";
}

async function removeLatestCategoryQueueItem(uuid: string, action: "create" | "update" | "delete"): Promise<void> {
  const item = (await db.sync_queue.where("uuid").equals(uuid).toArray())
    .filter((row) => row.entity === EXPENSE_CATEGORY_ENTITY && row.action === action)
    .sort((left, right) => (right.id ?? 0) - (left.id ?? 0))[0];
  if (item?.id !== undefined) await db.sync_queue.delete(item.id);
}

async function removeLatestFinanceQueueItem(
  entity: typeof EXPENSE_ENTITY | typeof RECEIVABLE_PAYABLE_ENTITY,
  uuid: string,
  action: "create" | "update" | "delete"
): Promise<void> {
  const item = (await db.sync_queue.where("uuid").equals(uuid).toArray())
    .filter((row) => row.entity === entity && row.action === action)
    .sort((left, right) => (right.id ?? 0) - (left.id ?? 0))[0];
  if (item?.id !== undefined) await db.sync_queue.delete(item.id);
}

function isLocalExpensePreview(row: AccountTransactionRow, expenseUuid?: string): boolean {
  const metadata = row.metadata as { local_preview?: unknown; expense_uuid?: unknown } | null | undefined;
  if (!metadata?.local_preview || !metadata.expense_uuid) return false;
  return !expenseUuid || String(metadata.expense_uuid) === expenseUuid;
}

async function localExpensePreviews(expenseUuid: string): Promise<AccountTransactionRow[]> {
  return db.account_transactions
    .filter((row) => isLocalExpensePreview(row, expenseUuid))
    .toArray();
}

async function clearLocalExpensePreviews(expenseUuid: string): Promise<void> {
  const previewUuids = (await localExpensePreviews(expenseUuid)).map((row) => row.uuid);
  if (previewUuids.length) await db.account_transactions.bulkDelete(previewUuids);
}

async function restoreLocalExpensePreviews(rows: AccountTransactionRow[]): Promise<void> {
  if (rows.length) await db.account_transactions.bulkPut(rows);
}

async function pendingExpenseAction(uuid: string): Promise<"create" | "update" | "delete" | null> {
  const item = (await db.sync_queue.where("uuid").equals(uuid).toArray())
    .filter((row) => row.entity === EXPENSE_ENTITY)
    .sort((left, right) => (right.id ?? 0) - (left.id ?? 0))[0];
  return item?.action ?? null;
}

async function accountHasPendingCreate(accountUuid: string): Promise<boolean> {
  const item = (await db.sync_queue.where("uuid").equals(accountUuid).toArray())
    .find((row) => row.entity === "accounts" && row.action === "create");
  return Boolean(item);
}

async function resolveExpenseAccount(input: ExpenseInput): Promise<AccountRow> {
  const accountUuid = trimText(input.account_uuid, 100);
  const accountId = Number(input.account_id ?? 0);
  const account = accountUuid
    ? await db.accounts.get(accountUuid)
    : await db.accounts.filter((row) => Number(row.id ?? 0) === accountId).first();

  if (!account || Number(account.id ?? 0) <= 0) {
    throw new Error("Payment account is required for an expense.");
  }
  if (normalizeStatus(account.status, "inactive") !== "active") {
    throw new Error("Selected payment account is inactive or unavailable.");
  }

  const expenseCurrency = normalizeCurrency(input.currency_code ?? "USD");
  const accountCurrency = normalizeCurrency(account.currency ?? "USD");
  if (expenseCurrency !== accountCurrency) {
    throw new Error("Expense currency must match the selected payment account currency.");
  }

  return account;
}

function expensePreviewRow(
  expense: ExpenseRow,
  account: AccountRow,
  direction: "in" | "out",
  amount: number,
  kind: "reverse" | "post"
): AccountTransactionRow {
  const timestamp = nowTs();
  const currency = normalizeCurrency(account.currency ?? expense.currency_code ?? "USD");
  return {
    uuid: `local-expense-ledger-${expense.uuid}-${kind}`,
    account_id: Number(account.id ?? 0),
    account_uuid: account.uuid,
    account_name: account.name,
    account_currency: currency,
    direction,
    amount: toMoney(amount),
    currency_code: currency,
    exchange_rate_snapshot: currency === "USD" ? 1 : null,
    amount_usd: currency === "USD" ? toMoney(amount) : null,
    module: "expenses",
    reference_type: kind === "reverse" ? "expense_reversal_preview" : "expense_preview",
    reference_uuid: expense.uuid,
    description: `${kind === "reverse" ? "Pending reversal for" : "Pending posting for"} expense ${expense.expense_number}`,
    payment_method: "expense",
    transaction_date: expense.expense_date,
    status: "posted",
    reversal_of_id: null,
    metadata: {
      local_preview: true,
      expense_uuid: expense.uuid,
      preview_kind: kind,
    },
    created_at: timestamp,
    updated_at: timestamp,
  };
}

async function replaceExpenseBalancePreview(
  existing: ExpenseRow | null,
  next: ExpenseRow | null,
  nextAccount: AccountRow | null
): Promise<void> {
  const expenseUuid = next?.uuid ?? existing?.uuid;
  if (!expenseUuid) return;
  await clearLocalExpensePreviews(expenseUuid);
  if (next?.approval_status === "pending" || (!next && existing?.approval_status === "pending")) return;

  const previews: AccountTransactionRow[] = [];
  if (existing?.account_transaction_uuid && existing.account_uuid) {
    const previousAccount = await db.accounts.get(existing.account_uuid);
    if (previousAccount) {
      previews.push(
        expensePreviewRow(
          existing,
          previousAccount,
          "in",
          Number(existing.account_amount ?? existing.amount ?? 0),
          "reverse"
        )
      );
    }
  }
  if (next && nextAccount) {
    previews.push(expensePreviewRow(next, nextAccount, "out", next.amount, "post"));
  }
  if (previews.length) await db.account_transactions.bulkPut(previews);
  emitAppEvent("accounts:changed", { expenseUuid });
}

async function reconcileDuplicateExpenseCategories(preferredUuids: Set<string> = new Set()): Promise<number> {
  const rows = (await db.expense_categories.toArray()).map(sanitizeExpenseCategory).filter((row) => row.uuid && row.name);
  const pending = await db.sync_queue.where("entity").equals(EXPENSE_CATEGORY_ENTITY).toArray();
  const locked = new Set(pending.map((row) => row.uuid));
  const groups = new Map<string, ExpenseCategoryRow[]>();
  for (const row of rows) {
    const key = categoryNameKey(row.name);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  let removed = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((left, right) => Number(right.updated_at ?? 0) - Number(left.updated_at ?? 0));
    const canonical = sorted.find((row) => preferredUuids.has(row.uuid)) ?? sorted.find((row) => locked.has(row.uuid)) ?? sorted[0];
    for (const duplicate of sorted) {
      if (duplicate.uuid === canonical.uuid || locked.has(duplicate.uuid)) continue;
      const linked = await db.expenses.where("expense_category_uuid").equals(duplicate.uuid).toArray();
      if (linked.length) {
        await db.expenses.bulkPut(linked.map((expense) => sanitizeExpense({
          ...expense,
          expense_category_uuid: canonical.uuid,
          expense_category_name: canonical.name,
          updated_at: nowTs(),
        })));
      }
      await db.expense_categories.delete(duplicate.uuid);
      removed += 1;
    }
  }
  return removed;
}

function markExpenseCategoriesInitialized(): void {
  if (typeof window !== "undefined") window.localStorage.setItem(EXPENSE_CATEGORY_INITIALIZED_KEY, "true");
}

function expenseCategoriesInitialized(): boolean {
  return typeof window !== "undefined" && window.localStorage.getItem(EXPENSE_CATEGORY_INITIALIZED_KEY) === "true";
}

export async function ensureDefaultExpenseCategories(): Promise<ExpenseCategoryRow[]> {
  await reconcileDuplicateExpenseCategories();
  const existing = await db.expense_categories.toArray();
  if (existing.length > 0) {
    markExpenseCategoriesInitialized();
    return existing.map(sanitizeExpenseCategory).sort((left, right) => left.name.localeCompare(right.name));
  }
  if (isOnline() || expenseCategoriesInitialized()) return [];

  const rows = await db.transaction("rw", db.expense_categories, async () => {
    const current = await db.expense_categories.toArray();
    if (current.length > 0) return current.map(sanitizeExpenseCategory);
    const timestamp = nowTs();
    const defaults = DEFAULT_EXPENSE_CATEGORIES.map((item) => sanitizeExpenseCategory({
      ...item,
      is_active: true,
      created_at: timestamp,
      updated_at: timestamp,
    }));
    await db.expense_categories.bulkPut(defaults);
    return defaults;
  });

  markExpenseCategoriesInitialized();
  emitAppEvent(CHANGE_EVENT, { entity: EXPENSE_CATEGORY_ENTITY, action: "seed" });
  return rows;
}

async function migrateLegacyExpenseCategoriesToServer(): Promise<void> {
  if (!isOnline() || typeof window === "undefined") return;
  const migrationKey = "expense_categories_server_migrated_v1";
  if (window.localStorage.getItem(migrationKey) === "true") return;

  await reconcileDuplicateExpenseCategories();
  const rows = await db.expense_categories.toArray();
  for (const row of rows) {
    try {
      await api.post("/api/expense-categories", { uuid: row.uuid, ...categoryPayload(row) });
    } catch (error: unknown) {
      const status = getApiStatus(error);
      if (status !== 409 && status !== 422) throw error;
    }
  }
  window.localStorage.setItem(migrationKey, "true");
}

export async function expenseCategoriesPullToLocal(): Promise<{ pulled: number }> {
  if (!isOnline()) return { pulled: 0 };
  await migrateLegacyExpenseCategoriesToServer();

  const remote: Obj[] = [];
  let page = 1;
  while (true) {
    const response = await api.get("/api/expense-categories", { params: { offline: 1, page, per_page: PULL_PAGE_SIZE } });
    if (page === 1 && Array.isArray(response.data?.ledger_accounts)) {
      await db.api_cache.put({ key: "expense-ledger-options", data: response.data.ledger_accounts, updated_at: nowTs(), ttl_seconds: 365 * 86400 });
    }
    const parsed = parseCategoryPayload(response.data);
    remote.push(...parsed.list);
    if (!parsed.hasMore) break;
    page += 1;
  }

  const pending = await db.sync_queue.where("entity").equals(EXPENSE_CATEGORY_ENTITY).toArray();
  const locked = new Set(pending.map((row) => row.uuid));
  const deletedUuids = new Set(remote.filter(isDeletedCategory).map((row) => trimText(row.uuid, 100)).filter(Boolean));
  const activeRows = remote.filter((row) => !isDeletedCategory(row)).map(sanitizeExpenseCategory).filter((row) => row.uuid && row.name);
  const activeUuids = new Set(activeRows.map((row) => row.uuid));

  for (const uuid of deletedUuids) {
    if (!locked.has(uuid)) await db.expense_categories.delete(uuid);
  }
  const unlockedRows = activeRows.filter((row) => !locked.has(row.uuid));
  if (unlockedRows.length) await db.expense_categories.bulkPut(unlockedRows);

  const stale = (await db.expense_categories.toArray())
    .filter((row) => !activeUuids.has(row.uuid) && !locked.has(row.uuid))
    .map((row) => row.uuid);
  if (stale.length) await db.expense_categories.bulkDelete(stale);

  await reconcileDuplicateExpenseCategories(activeUuids);
  markExpenseCategoriesInitialized();
  return { pulled: activeRows.length + deletedUuids.size };
}

async function migrateLegacyExpensesToServer(): Promise<void> {
  if (!isOnline() || typeof window === "undefined") return;
  if (window.localStorage.getItem(EXPENSE_MIGRATED_KEY) === "true") return;

  const rows = await db.expenses.toArray();
  for (const row of rows) {
    const normalized = sanitizeExpense(row);
    if (normalized.account_transaction_uuid || (!normalized.account_id && !normalized.account_uuid)) continue;
    await uploadAccountingEvidence(expensePayload(normalized));
    const response = await api.post("/api/expenses", {
      uuid: normalized.uuid,
      ...expensePayload(normalized),
    });
    const remote = sanitizeExpense(asObj(response.data).data ?? normalized);
    await db.expenses.put(sanitizeExpense({
      ...remote,
      attachments: normalized.attachments ?? [],
    }));
  }

  window.localStorage.setItem(EXPENSE_MIGRATED_KEY, "true");
}

async function migrateLegacyReceivablePayablesToServer(): Promise<void> {
  if (!isOnline() || typeof window === "undefined") return;
  if (window.localStorage.getItem(RECEIVABLE_PAYABLE_MIGRATED_KEY) === "true") return;

  const rows = await db.receivable_payables.toArray();
  for (const row of rows) {
    const normalized = sanitizeReceivablePayable(row);
    const response = await api.post("/api/receivable-payables", {
      uuid: normalized.uuid,
      ...receivablePayablePayload(normalized),
    });
    await db.receivable_payables.put(
      sanitizeReceivablePayable(asObj(response.data).data ?? normalized)
    );
  }

  window.localStorage.setItem(RECEIVABLE_PAYABLE_MIGRATED_KEY, "true");
}

export async function expensesPullToLocal(): Promise<{ pulled: number }> {
  if (!isOnline()) return { pulled: 0 };
  await migrateLegacyExpensesToServer();

  const remote: Obj[] = [];
  let page = 1;
  while (true) {
    const response = await api.get("/api/expenses", {
      params: { offline: 1, page, per_page: PULL_PAGE_SIZE },
    });
    const parsed = parseCategoryPayload(response.data);
    remote.push(...parsed.list);
    if (!parsed.hasMore) break;
    page += 1;
  }

  const pending = await db.sync_queue.where("entity").equals(EXPENSE_ENTITY).toArray();
  const locked = new Set(pending.map((row) => row.uuid));
  const deletedUuids = new Set(
    remote.filter(isDeletedFinanceRecord).map((row) => trimText(row.uuid, 100)).filter(Boolean)
  );
  const activeRows = remote
    .filter((row) => !isDeletedFinanceRecord(row))
    .map(sanitizeExpense)
    .filter((row) => row.uuid);
  const activeUuids = new Set(activeRows.map((row) => row.uuid));

  for (const uuid of deletedUuids) {
    if (!locked.has(uuid)) await db.expenses.delete(uuid);
  }

  const mergedRows: ExpenseRow[] = [];
  for (const row of activeRows) {
    if (locked.has(row.uuid)) continue;
    const existing = await db.expenses.get(row.uuid);
    mergedRows.push(sanitizeExpense({
      ...row,
      attachments: existing?.attachments ?? [],
    }));
  }
  if (mergedRows.length) await db.expenses.bulkPut(mergedRows);

  const stale = (await db.expenses.toArray())
    .filter((row) => !activeUuids.has(row.uuid) && !locked.has(row.uuid))
    .map((row) => row.uuid);
  if (stale.length) await db.expenses.bulkDelete(stale);

  return { pulled: activeRows.length + deletedUuids.size };
}

export async function receivablePayablesPullToLocal(): Promise<{ pulled: number }> {
  if (!isOnline()) return { pulled: 0 };
  await migrateLegacyReceivablePayablesToServer();

  const remote: Obj[] = [];
  let page = 1;
  while (true) {
    const response = await api.get("/api/receivable-payables", {
      params: { offline: 1, page, per_page: PULL_PAGE_SIZE },
    });
    const parsed = parseCategoryPayload(response.data);
    remote.push(...parsed.list);
    if (!parsed.hasMore) break;
    page += 1;
  }

  const pending = await db.sync_queue.where("entity").equals(RECEIVABLE_PAYABLE_ENTITY).toArray();
  const locked = new Set(pending.map((row) => row.uuid));
  const deletedUuids = new Set(
    remote.filter(isDeletedFinanceRecord).map((row) => trimText(row.uuid, 100)).filter(Boolean)
  );
  const activeRows = remote
    .filter((row) => !isDeletedFinanceRecord(row))
    .map(sanitizeReceivablePayable)
    .filter((row) => row.uuid);
  const activeUuids = new Set(activeRows.map((row) => row.uuid));

  for (const uuid of deletedUuids) {
    if (!locked.has(uuid)) await db.receivable_payables.delete(uuid);
  }
  const unlockedRows = activeRows.filter((row) => !locked.has(row.uuid));
  if (unlockedRows.length) await db.receivable_payables.bulkPut(unlockedRows);

  const stale = (await db.receivable_payables.toArray())
    .filter((row) => !activeUuids.has(row.uuid) && !locked.has(row.uuid))
    .map((row) => row.uuid);
  if (stale.length) await db.receivable_payables.bulkDelete(stale);

  return { pulled: activeRows.length + deletedUuids.size };
}

export async function expenseLedgerOptions(): Promise<Array<{ code: string; name: string }>> {
  const cached = await db.api_cache.get("expense-ledger-options");
  return Array.isArray(cached?.data) ? cached.data : [];
}

export async function expenseCategoryListLocal(query: FinanceLocalQuery = {}): Promise<FinanceLocalPage<ExpenseCategoryRow>> {
  await ensureDefaultExpenseCategories();
  await reconcileDuplicateExpenseCategories();
  const rows = (await db.expense_categories.toArray())
    .map(sanitizeExpenseCategory)
    .filter((row) => matchesSearch([row.name, row.description, row.is_active ? "active" : "inactive"], query.q ?? ""))
    .sort((left, right) => left.name.localeCompare(right.name));
  return paginate(rows, query);
}

export async function expenseCategoryCreate(input: ExpenseCategoryInput): Promise<ExpenseCategoryRow> {
  const name = normalizeCategoryName(input.name);
  if (!name) throw new Error("Expense category name is required.");
  await reconcileDuplicateExpenseCategories();
  const duplicate = (await db.expense_categories.toArray()).find((row) => categoryNameKey(row.name) === categoryNameKey(name));
  if (duplicate) throw new Error("An expense category with this name already exists.");

  const timestamp = nowTs();
  const row = sanitizeExpenseCategory({
    uuid: makeUuid(), name, description: input.description, is_active: input.is_active !== false, ledger_account_code: input.ledger_account_code,
    created_at: timestamp, updated_at: timestamp,
  });
  let saved = row;
  if (!isOnline()) {
    await db.expense_categories.put(row);
    await enqueueSync({ entity: EXPENSE_CATEGORY_ENTITY, uuid: row.uuid, action: "create", payload: categoryPayload(row) });
  } else {
    try {
      const response = await api.post("/api/expense-categories", { uuid: row.uuid, ...categoryPayload(row) });
      saved = sanitizeExpenseCategory(asObj(response.data).data ?? row);
      await db.expense_categories.put(saved);
    } catch (error: unknown) {
      if ([409, 422].includes(getApiStatus(error) ?? 0)) throw new Error(getApiErrorMessage(error));
      await db.expense_categories.put(row);
      await enqueueSync({ entity: EXPENSE_CATEGORY_ENTITY, uuid: row.uuid, action: "create", payload: categoryPayload(row) });
    }
  }
  markExpenseCategoriesInitialized();
  emitAppEvent(CHANGE_EVENT, { entity: EXPENSE_CATEGORY_ENTITY, action: "create", uuid: row.uuid });
  return (await db.expense_categories.get(saved.uuid)) ?? saved;
}

export async function expenseCategoryUpdate(uuid: string, input: ExpenseCategoryInput): Promise<ExpenseCategoryRow> {
  const existing = await db.expense_categories.get(uuid);
  if (!existing) throw new Error("Expense category not found.");
  const name = normalizeCategoryName(input.name);
  if (!name) throw new Error("Expense category name is required.");
  const duplicate = (await db.expense_categories.toArray()).find((row) => row.uuid !== uuid && categoryNameKey(row.name) === categoryNameKey(name));
  if (duplicate) throw new Error("An expense category with this name already exists.");

  const updated = sanitizeExpenseCategory({ ...existing, name, description: input.description, is_active: input.is_active !== false, ledger_account_code: input.ledger_account_code ?? existing.ledger_account_code, updated_at: nowTs() });
  await db.expense_categories.put(updated);
  await enqueueSync({ entity: EXPENSE_CATEGORY_ENTITY, uuid, action: "update", payload: categoryPayload(updated), rollbackSnapshot: existing });

  if (isOnline()) {
    try {
      const response = await api.put(`/api/expense-categories/${uuid}`, categoryPayload(updated));
      await db.expense_categories.put(sanitizeExpenseCategory(asObj(response.data).data ?? updated));
      await removeLatestCategoryQueueItem(uuid, "update");
    } catch (error: unknown) {
      if ([409, 422, 404].includes(getApiStatus(error) ?? 0)) {
        await db.expense_categories.put(existing);
        await removeLatestCategoryQueueItem(uuid, "update");
        throw new Error(getApiErrorMessage(error));
      }
    }
  }

  const linkedExpenses = await db.expenses.where("expense_category_uuid").equals(uuid).toArray();
  if (linkedExpenses.length) await db.expenses.bulkPut(linkedExpenses.map((row) => sanitizeExpense({ ...row, expense_category_name: updated.name, updated_at: nowTs() })));
  emitAppEvent(CHANGE_EVENT, { entity: EXPENSE_CATEGORY_ENTITY, action: "update", uuid });
  return (await db.expense_categories.get(uuid)) ?? updated;
}

export async function expenseCategoryDelete(uuid: string): Promise<void> {
  const linkedCount = await db.expenses.where("expense_category_uuid").equals(uuid).count();
  if (linkedCount > 0) throw new Error("This category is already used by one or more expense records.");
  const existing = await db.expense_categories.get(uuid);
  if (!existing) return;

  await db.expense_categories.delete(uuid);
  await enqueueSync({ entity: EXPENSE_CATEGORY_ENTITY, uuid, action: "delete", payload: {}, rollbackSnapshot: existing });
  if (isOnline()) {
    try {
      await api.delete(`/api/expense-categories/${uuid}`);
      await removeLatestCategoryQueueItem(uuid, "delete");
    } catch (error: unknown) {
      if (getApiStatus(error)) {
        await db.expense_categories.put(existing);
        await removeLatestCategoryQueueItem(uuid, "delete");
        throw new Error(getApiErrorMessage(error));
      }
    }
  }
  markExpenseCategoriesInitialized();
  emitAppEvent(CHANGE_EVENT, { entity: EXPENSE_CATEGORY_ENTITY, action: "delete", uuid });
}

export async function expenseListLocal(query: FinanceLocalQuery = {}): Promise<FinanceLocalPage<ExpenseRow>> {
  await ensureDefaultExpenseCategories();
  const rows = (await db.expenses.toArray())
    .map(sanitizeExpense)
    .filter((row) =>
      matchesSearch(
        [
          row.expense_number,
          row.account_name,
          row.expense_category_name,
          row.expense_description,
          row.money_recipient,
          row.payment_status,
          row.currency_code,
        ],
        query.q ?? ""
      )
    )
    .sort((left, right) => {
      const dateDiff = Number(right.expense_date || 0) - Number(left.expense_date || 0);
      if (dateDiff !== 0) return dateDiff;
      return Number(right.updated_at || 0) - Number(left.updated_at || 0);
    });

  return paginate(rows, query);
}

export async function expenseCreate(input: ExpenseInput): Promise<ExpenseRow> {
  const amount = toMoney(input.amount);
  if (!(amount > 0)) {
    throw new Error("Expense amount must be greater than zero.");
  }

  const moneyRecipient = trimText(input.money_recipient, 255);
  if (!moneyRecipient) {
    throw new Error("Money recipient is required.");
  }

  const categoryUuid = trimOrNull(input.expense_category_uuid, 100);
  const category =
    categoryUuid ? await db.expense_categories.get(categoryUuid) : null;
  const account = await resolveExpenseAccount(input);
  const expenseNumbers = new Set((await db.expenses.toArray()).map((row) => trimText(row.expense_number, 120)).filter(Boolean));
  const timestamp = nowTs();
  const row = sanitizeExpense({
    uuid: makeUuid(),
    expense_number: buildSequenceNumber("EXP", expenseNumbers),
    expense_date: toTimestamp(input.expense_date, timestamp),
    amount,
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    account_id: Number(account.id),
    account_uuid: account.uuid,
    account_name: account.name,
    account_currency: normalizeCurrency(account.currency),
    expense_category_uuid: category?.uuid ?? categoryUuid,
    expense_category_name: category?.name ?? trimOrNull(input.expense_category_name, 160),
    expense_description: trimOrNull(input.expense_description, 5000),
    money_recipient: moneyRecipient,
    payment_status: "pending",
    attachments: Array.isArray(input.attachments) ? input.attachments.map(attachmentFromFile) : [],
    evidence_uuids: await Promise.all((input.attachments ?? []).map(cacheAccountingEvidence)),
    created_at: timestamp,
    updated_at: timestamp,
  });

  let saved = row;
  const canPostDirectly = isOnline() && !(await accountHasPendingCreate(account.uuid));
  if (!canPostDirectly) {
    await db.expenses.put(row);
    await replaceExpenseBalancePreview(null, row, account);
    await enqueueSync({
      entity: EXPENSE_ENTITY,
      uuid: row.uuid,
      action: "create",
      payload: expensePayload(row),
    });
  } else {
    try {
      await uploadAccountingEvidence(expensePayload(row));
      const response = await api.post("/api/expenses", {
        uuid: row.uuid,
        ...expensePayload(row),
      });
      saved = sanitizeExpense({
        ...asObj(asObj(response.data).data ?? row),
        attachments: row.attachments ?? [],
      });
      await db.expenses.put(saved);
      await clearLocalExpensePreviews(row.uuid);
    } catch (error: unknown) {
      if (isClientRejection(getApiStatus(error))) {
        throw new Error(getApiErrorMessage(error));
      }
      await db.expenses.put(row);
      await replaceExpenseBalancePreview(null, row, account);
      await enqueueSync({
        entity: EXPENSE_ENTITY,
        uuid: row.uuid,
        action: "create",
        payload: expensePayload(row),
      });
    }
  }

  emitAppEvent(CHANGE_EVENT, { entity: EXPENSE_ENTITY, action: "create", uuid: row.uuid });
  emitAppEvent("accounts:changed", { accountUuid: account.uuid, expenseUuid: row.uuid });
  return (await db.expenses.get(saved.uuid)) ?? saved;
}

export async function expenseUpdate(uuid: string, input: ExpenseInput): Promise<ExpenseRow> {
  const existing = await db.expenses.get(uuid);
  if (!existing) {
    throw new Error("Expense record not found.");
  }
  if (existing.account_transaction_uuid) throw new Error("A paid expense cannot be edited. Use an approved accounting adjustment.");

  const amount = toMoney(input.amount);
  if (!(amount > 0)) {
    throw new Error("Expense amount must be greater than zero.");
  }

  const moneyRecipient = trimText(input.money_recipient, 255);
  if (!moneyRecipient) {
    throw new Error("Money recipient is required.");
  }

  const categoryUuid = trimOrNull(input.expense_category_uuid, 100);
  const category =
    categoryUuid ? await db.expense_categories.get(categoryUuid) : null;
  const account = await resolveExpenseAccount(input);
  const previousPreviews = await localExpensePreviews(uuid);
  const queuedActionBefore = await pendingExpenseAction(uuid);

  const updated = sanitizeExpense({
    ...existing,
    approval_status: "pending",
    rejection_reason: null,
    evidence_uuids: [...(existing.evidence_uuids ?? []), ...await Promise.all((input.attachments ?? []).map(cacheAccountingEvidence))],
    expense_date: toTimestamp(input.expense_date, existing.expense_date),
    amount,
    currency_code: normalizeCurrency(input.currency_code ?? existing.currency_code ?? "USD"),
    account_id: Number(account.id),
    account_uuid: account.uuid,
    account_name: account.name,
    account_currency: normalizeCurrency(account.currency),
    expense_category_uuid: category?.uuid ?? categoryUuid,
    expense_category_name: category?.name ?? trimOrNull(input.expense_category_name ?? existing.expense_category_name, 160),
    expense_description: trimOrNull(input.expense_description, 5000),
    money_recipient: moneyRecipient,
    payment_status: "pending",
    attachments: [
      ...(Array.isArray(existing.attachments) ? existing.attachments : []),
      ...(Array.isArray(input.attachments) ? input.attachments.map(attachmentFromFile) : []),
    ],
    updated_at: nowTs(),
  });

  await db.expenses.put(updated);
  await replaceExpenseBalancePreview(existing, updated, account);
  await enqueueSync({
    entity: EXPENSE_ENTITY,
    uuid,
    action: "update",
    payload: expensePayload(updated),
    rollbackSnapshot: existing,
  });

  const canPostDirectly = isOnline() && queuedActionBefore !== "create" && !(await accountHasPendingCreate(account.uuid));
  if (canPostDirectly) {
    try {
      await uploadAccountingEvidence(expensePayload(updated));
      const response = await api.put(`/api/expenses/${uuid}`, expensePayload(updated));
      await db.expenses.put(sanitizeExpense({
        ...asObj(asObj(response.data).data ?? updated),
        attachments: updated.attachments ?? [],
      }));
      await clearLocalExpensePreviews(uuid);
      await removeLatestFinanceQueueItem(EXPENSE_ENTITY, uuid, "update");
    } catch (error: unknown) {
      if (isClientRejection(getApiStatus(error))) {
        await db.expenses.put(existing);
        await clearLocalExpensePreviews(uuid);
        await restoreLocalExpensePreviews(previousPreviews);
        await removeLatestFinanceQueueItem(EXPENSE_ENTITY, uuid, "update");
        throw new Error(getApiErrorMessage(error));
      }
    }
  }

  emitAppEvent(CHANGE_EVENT, { entity: EXPENSE_ENTITY, action: "update", uuid });
  emitAppEvent("accounts:changed", { accountUuid: account.uuid, expenseUuid: uuid });
  return (await db.expenses.get(uuid)) ?? updated;
}

export async function expenseDelete(uuid: string): Promise<void> {
  const existing = await db.expenses.get(uuid);
  if (!existing) return;
  if (existing.account_transaction_uuid) throw new Error("A paid expense cannot be deleted. Use an approved accounting adjustment.");
  const previousPreviews = await localExpensePreviews(uuid);
  const queuedActionBefore = await pendingExpenseAction(uuid);

  await db.expenses.delete(uuid);
  await replaceExpenseBalancePreview(existing, null, null);
  await enqueueSync({
    entity: EXPENSE_ENTITY,
    uuid,
    action: "delete",
    payload: {},
    rollbackSnapshot: existing,
  });
  if (isOnline() && queuedActionBefore !== "create") {
    try {
      await api.delete(`/api/expenses/${uuid}`);
      await clearLocalExpensePreviews(uuid);
      await removeLatestFinanceQueueItem(EXPENSE_ENTITY, uuid, "delete");
    } catch (error: unknown) {
      if (isClientRejection(getApiStatus(error))) {
        await db.expenses.put(existing);
        await clearLocalExpensePreviews(uuid);
        await restoreLocalExpensePreviews(previousPreviews);
        await removeLatestFinanceQueueItem(EXPENSE_ENTITY, uuid, "delete");
        throw new Error(getApiErrorMessage(error));
      }
    }
  }
  emitAppEvent(CHANGE_EVENT, { entity: EXPENSE_ENTITY, action: "delete", uuid });
  emitAppEvent("accounts:changed", { accountUuid: existing.account_uuid ?? null, expenseUuid: uuid });
}

export async function receivablePayableListLocal(
  query: FinanceLocalQuery = {}
): Promise<FinanceLocalPage<ReceivablePayableRow>> {
  const rows = (await db.receivable_payables.toArray())
    .map(sanitizeReceivablePayable)
    .filter((row) =>
      matchesSearch(
        [row.entry_number, row.entry_type, row.person_company_name, row.payment_status, row.notes, row.currency_code],
        query.q ?? ""
      )
    )
    .sort((left, right) => {
      const dateDiff = Number(left.due_date || 0) - Number(right.due_date || 0);
      if (dateDiff !== 0) return dateDiff;
      return Number(right.updated_at || 0) - Number(left.updated_at || 0);
    });

  return paginate(rows, query);
}

export async function receivablePayableCreate(input: ReceivablePayableInput): Promise<ReceivablePayableRow> {
  const personCompanyName = trimText(input.person_company_name, 255);
  if (!personCompanyName) {
    throw new Error("Person or company name is required.");
  }

  const amount = toMoney(input.amount);
  if (!(amount > 0)) {
    throw new Error("Amount must be greater than zero.");
  }

  const entryNumbers = new Set(
    (await db.receivable_payables.toArray()).map((row) => trimText(row.entry_number, 120)).filter(Boolean)
  );
  const prefix = input.entry_type === "receivable" ? "REC" : "PAY";
  const timestamp = nowTs();
  const row = sanitizeReceivablePayable({
    uuid: makeUuid(),
    entry_number: buildSequenceNumber(prefix, entryNumbers),
    entry_type: input.entry_type,
    person_company_name: personCompanyName,
    amount,
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    due_date: toTimestamp(input.due_date, timestamp),
    payment_status: normalizeStatus(input.payment_status, "pending"),
    notes: trimOrNull(input.notes, 5000),
    created_at: timestamp,
    updated_at: timestamp,
  });

  let saved = row;
  if (!isOnline()) {
    await db.receivable_payables.put(row);
    await enqueueSync({
      entity: RECEIVABLE_PAYABLE_ENTITY,
      uuid: row.uuid,
      action: "create",
      payload: receivablePayablePayload(row),
    });
  } else {
    try {
      const response = await api.post("/api/receivable-payables", {
        uuid: row.uuid,
        ...receivablePayablePayload(row),
      });
      saved = sanitizeReceivablePayable(asObj(response.data).data ?? row);
      await db.receivable_payables.put(saved);
    } catch (error: unknown) {
      if (isClientRejection(getApiStatus(error))) {
        throw new Error(getApiErrorMessage(error));
      }
      await db.receivable_payables.put(row);
      await enqueueSync({
        entity: RECEIVABLE_PAYABLE_ENTITY,
        uuid: row.uuid,
        action: "create",
        payload: receivablePayablePayload(row),
      });
    }
  }

  emitAppEvent(CHANGE_EVENT, { entity: RECEIVABLE_PAYABLE_ENTITY, action: "create", uuid: row.uuid });
  return (await db.receivable_payables.get(saved.uuid)) ?? saved;
}

export async function receivablePayableUpdate(
  uuid: string,
  input: ReceivablePayableInput
): Promise<ReceivablePayableRow> {
  const existing = await db.receivable_payables.get(uuid);
  if (!existing) {
    throw new Error("Receivable / payable entry not found.");
  }

  const personCompanyName = trimText(input.person_company_name, 255);
  if (!personCompanyName) {
    throw new Error("Person or company name is required.");
  }

  const amount = toMoney(input.amount);
  if (!(amount > 0)) {
    throw new Error("Amount must be greater than zero.");
  }

  const updated = sanitizeReceivablePayable({
    ...existing,
    entry_type: input.entry_type,
    person_company_name: personCompanyName,
    amount,
    currency_code: normalizeCurrency(input.currency_code ?? existing.currency_code ?? "USD"),
    due_date: toTimestamp(input.due_date, existing.due_date),
    payment_status: normalizeStatus(input.payment_status, existing.payment_status),
    notes: trimOrNull(input.notes, 5000),
    updated_at: nowTs(),
  });

  await db.receivable_payables.put(updated);
  await enqueueSync({
    entity: RECEIVABLE_PAYABLE_ENTITY,
    uuid,
    action: "update",
    payload: receivablePayablePayload(updated),
    rollbackSnapshot: existing,
  });

  if (isOnline()) {
    try {
      const response = await api.put(`/api/receivable-payables/${uuid}`, receivablePayablePayload(updated));
      await db.receivable_payables.put(
        sanitizeReceivablePayable(asObj(response.data).data ?? updated)
      );
      await removeLatestFinanceQueueItem(RECEIVABLE_PAYABLE_ENTITY, uuid, "update");
    } catch (error: unknown) {
      if (isClientRejection(getApiStatus(error))) {
        await db.receivable_payables.put(existing);
        await removeLatestFinanceQueueItem(RECEIVABLE_PAYABLE_ENTITY, uuid, "update");
        throw new Error(getApiErrorMessage(error));
      }
    }
  }

  emitAppEvent(CHANGE_EVENT, { entity: RECEIVABLE_PAYABLE_ENTITY, action: "update", uuid });
  return (await db.receivable_payables.get(uuid)) ?? updated;
}

export async function receivablePayableDelete(uuid: string): Promise<void> {
  const existing = await db.receivable_payables.get(uuid);
  if (!existing) return;

  await db.receivable_payables.delete(uuid);
  await enqueueSync({
    entity: RECEIVABLE_PAYABLE_ENTITY,
    uuid,
    action: "delete",
    payload: {},
    rollbackSnapshot: existing,
  });
  if (isOnline()) {
    try {
      await api.delete(`/api/receivable-payables/${uuid}`);
      await removeLatestFinanceQueueItem(RECEIVABLE_PAYABLE_ENTITY, uuid, "delete");
    } catch (error: unknown) {
      if (isClientRejection(getApiStatus(error))) {
        await db.receivable_payables.put(existing);
        await removeLatestFinanceQueueItem(RECEIVABLE_PAYABLE_ENTITY, uuid, "delete");
        throw new Error(getApiErrorMessage(error));
      }
    }
  }
  emitAppEvent(CHANGE_EVENT, { entity: RECEIVABLE_PAYABLE_ENTITY, action: "delete", uuid });
}
