"use client";

import {
  db,
  type AccountRow,
  type AccountTransactionRow,
  type ExpenseRow,
  type OfflineFileAttachmentRow,
  type ProjectContractPaymentRow,
  type ProjectContractRow,
  type ReceivablePayableRow,
} from "@/db/localDB";
import { api } from "@/lib/api";
import { emitAppEvent } from "@/lib/appEvents";
import { normalizeCurrency, roundMoney, type SupportedCurrency } from "@/lib/currency";
import { notifyInfo } from "@/lib/notify";
import { getOfflineModuleRetentionDays } from "@/modules/offline-policy/offline-policy.repo";
import { enqueueSync } from "@/sync/queue";

export const PROJECT_CONTRACTS_EVENT = "project-contracts:changed";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 500;
const PULL_PAGE_SIZE = 200;
const RETENTION_DAYS = 365;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CONTRACTOR_EXPENSE_CATEGORY = "Contractor Payments";
const PROJECT_CONTRACTS_CURSOR_KEY = "project_contracts_sync_cursor";
const PROJECT_CONTRACT_PAYMENTS_CURSOR_KEY = "project_contract_payments_sync_cursor";
const PROJECT_CONTRACTS_CLEANUP_KEY = "project_contracts_last_cleanup_ms";
const PROJECT_CONTRACT_PAYMENTS_CLEANUP_KEY = "project_contract_payments_last_cleanup_ms";
const isValidationError = (status?: number) => status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;

type Obj = Record<string, unknown>;

export type ProjectContractQuery = {
  page?: number;
  pageSize?: number;
  q?: string;
  projectId?: number | null;
};

export type LocalPage<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
};

export type ProjectContractInput = {
  contract_role: ProjectContractRow["contract_role"];
  parent_contract_uuid?: string | null;
  project_id?: number | null;
  township_id?: number | null;
  apartment_id?: number | null;
  contractor_id?: number | null;
  contractor_name?: string | null;
  scope_type: ProjectContractRow["scope_type"];
  scope_description: string;
  contract_amount: number;
  currency_code?: SupportedCurrency | string | null;
  retention_percent?: number;
  advance_amount?: number;
  progress_percent?: number;
  status?: ProjectContractRow["status"];
  start_date?: string | number | null;
  end_date?: string | number | null;
  notes?: string | null;
  attachments?: File[] | null;
};

export type ProjectContractPaymentInput = {
  contract_uuid: string;
  amount: number;
  currency_code?: SupportedCurrency | string | null;
  payment_date: string | number;
  payment_method?: string | null;
  account_id: number;
  notes?: string | null;
};

const isOnline = () => typeof navigator !== "undefined" && navigator.onLine;
const obj = (value: unknown): Obj => (typeof value === "object" && value !== null ? (value as Obj) : {});

function lsGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(key);
}

function lsSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, value);
}

function lsRemove(key: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(key);
}

function lsNum(key: string): number | null {
  const raw = lsGet(key);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function getApiStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } }).response?.status;
}

function getApiErrorMessage(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown; errors?: unknown } } }).response?.data;
  if (typeof data?.message === "string" && data.message.trim()) return data.message;
  if (data?.errors && typeof data.errors === "object") {
    for (const key of Object.keys(data.errors)) {
      const value = (data.errors as Obj)[key];
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    }
  }
  return "Validation failed on server.";
}

function nowTs(): number {
  return Date.now();
}

function makeUuid(prefix = "local"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function deriveIdFromUuid(uuid: string): number {
  let hash = 0;
  for (let index = 0; index < uuid.length; index += 1) {
    hash = (hash * 31 + uuid.charCodeAt(index)) >>> 0;
  }
  return hash || 1;
}

function toRowId(value: unknown, uuid: string): number {
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed);
  return deriveIdFromUuid(uuid);
}

function toNullableId(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.trunc(parsed);
}

function trimText(value: unknown, max = 255): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function trimOrNull(value: unknown, max = 5000): string | null {
  const trimmed = trimText(value, max);
  return trimmed || null;
}

function toTs(value: unknown, fallback = nowTs()): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toNullableTs(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return toTs(value);
}

function toMoney(value: unknown): number {
  return roundMoney(Number(value ?? 0));
}

function toPercent(value: unknown): number {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(100, Math.max(0, Number(parsed.toFixed(2))));
}

function clampPage(value?: number): number {
  const parsed = Number(value ?? 1);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 1;
}

function clampPageSize(value?: number): number {
  const parsed = Number(value ?? DEFAULT_PAGE_SIZE);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.trunc(parsed));
}

function buildSequenceNumber(prefix: string, existingNumbers: Set<string>): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const suffix = Math.floor(1000 + Math.random() * 9000);
    const candidate = `${prefix}-${stamp}-${suffix}`;
    if (!existingNumbers.has(candidate)) return candidate;
  }
  return `${prefix}-${stamp}-${Date.now().toString().slice(-6)}`;
}

function attachmentFromFile(file: File): OfflineFileAttachmentRow {
  return {
    id: makeUuid("attachment"),
    file_name: trimText(file.name, 255) || "attachment",
    file_type: trimText(file.type, 120) || "application/octet-stream",
    file_size: Number(file.size || 0),
    file_blob: file,
    created_at: nowTs(),
  };
}

function matchesSearch(values: unknown[], query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return values.some((value) => String(value ?? "").toLowerCase().includes(normalized));
}

function validNumericId(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.trunc(parsed);
}

async function findProjectByLocalId(id: unknown) {
  const numericId = validNumericId(id);
  if (!numericId) return undefined;
  return db.projects.filter((row) => Number(row.id ?? 0) === numericId).first();
}

async function findTownshipByLocalId(id: unknown) {
  const numericId = validNumericId(id);
  if (!numericId) return undefined;
  return db.townships.filter((row) => Number(row.id ?? 0) === numericId).first();
}

async function findApartmentByLocalId(id: unknown) {
  const numericId = validNumericId(id);
  if (!numericId) return undefined;
  return db.apartments.filter((row) => Number(row.id ?? 0) === numericId).first();
}

async function findVendorByLocalId(id: unknown) {
  const numericId = validNumericId(id);
  if (!numericId) return undefined;
  return db.vendors.filter((row) => Number(row.id ?? 0) === numericId).first();
}

async function findAccountByLocalId(id: unknown) {
  const numericId = validNumericId(id);
  if (!numericId) return undefined;
  return db.accounts.filter((row) => Number(row.id ?? 0) === numericId).first();
}

function paginate<T>(rows: T[], query: ProjectContractQuery): LocalPage<T> {
  const page = clampPage(query.page);
  const pageSize = clampPageSize(query.pageSize);
  const total = rows.length;
  const offset = (page - 1) * pageSize;
  const items = rows.slice(offset, offset + pageSize);
  return { items, page, pageSize, total, hasMore: offset + items.length < total };
}

function normalizeContractStatus(value: unknown): ProjectContractRow["status"] {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["active", "paused", "completed", "terminated"].includes(normalized)) {
    return normalized as ProjectContractRow["status"];
  }
  return "draft";
}

function normalizeContractRole(value: unknown): ProjectContractRow["contract_role"] {
  return String(value ?? "").trim().toLowerCase() === "subcontractor" ? "subcontractor" : "main_contractor";
}

function normalizeScopeType(value: unknown): ProjectContractRow["scope_type"] {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["township", "apartment", "service"].includes(normalized)) {
    return normalized as ProjectContractRow["scope_type"];
  }
  return "project";
}

function recalcContract(row: ProjectContractRow, paidAmount?: number): ProjectContractRow {
  const paid = toMoney(paidAmount ?? row.paid_amount ?? 0);
  const amount = toMoney(row.contract_amount);
  return {
    ...row,
    contract_amount: amount,
    retention_percent: toPercent(row.retention_percent),
    advance_amount: toMoney(row.advance_amount),
    paid_amount: paid,
    payable_amount: toMoney(Math.max(0, amount - paid)),
    progress_percent: toPercent(row.progress_percent),
  };
}

function isDeletedRecord(input: unknown): boolean {
  const record = obj(input);
  return record.deleted_at !== null && record.deleted_at !== undefined && String(record.deleted_at).trim() !== "";
}

function sanitizeAttachmentMeta(input: unknown): OfflineFileAttachmentRow {
  const record = obj(input);
  const fileType = trimText(record.file_type ?? record.type, 120) || "application/octet-stream";
  return {
    id: trimText(record.id, 120) || makeUuid("attachment"),
    file_name: trimText(record.file_name ?? record.name, 255) || "attachment",
    file_type: fileType,
    file_size: Number(record.file_size ?? record.size ?? 0) || 0,
    file_blob: typeof Blob !== "undefined" ? new Blob([], { type: fileType }) : ({} as Blob),
    created_at: toTs(record.created_at),
  };
}

function sanitizeContract(input: unknown): ProjectContractRow {
  const record = obj(input);
  const uuid = trimText(record.uuid, 100);
  return recalcContract({
    id: toRowId(record.id, uuid),
    uuid,
    contract_number: trimText(record.contract_number, 80),
    contract_role: normalizeContractRole(record.contract_role),
    parent_contract_uuid: trimOrNull(record.parent_contract_uuid, 100),
    parent_contract_number: trimOrNull(record.parent_contract_number, 80),
    project_id: toNullableId(record.project_id),
    project_uuid: trimOrNull(record.project_uuid, 100),
    project_name: trimOrNull(record.project_name, 255),
    township_id: toNullableId(record.township_id),
    township_uuid: trimOrNull(record.township_uuid, 100),
    township_name: trimOrNull(record.township_name, 255),
    apartment_id: toNullableId(record.apartment_id),
    apartment_uuid: trimOrNull(record.apartment_uuid, 100),
    apartment_code: trimOrNull(record.apartment_code, 100),
    contractor_id: toNullableId(record.contractor_id),
    contractor_uuid: trimOrNull(record.contractor_uuid, 100),
    contractor_name: trimOrNull(record.contractor_name, 255) ?? "",
    scope_type: normalizeScopeType(record.scope_type),
    scope_description: trimText(record.scope_description, 5000),
    contract_amount: toMoney(record.contract_amount),
    currency_code: normalizeCurrency(record.currency_code ?? "USD"),
    retention_percent: toPercent(record.retention_percent),
    advance_amount: toMoney(record.advance_amount),
    paid_amount: toMoney(record.paid_amount),
    payable_amount: toMoney(record.payable_amount),
    progress_percent: toPercent(record.progress_percent),
    status: normalizeContractStatus(record.status),
    start_date: toNullableTs(record.start_date),
    end_date: toNullableTs(record.end_date),
    notes: trimOrNull(record.notes, 5000),
    attachments: Array.isArray(record.attachments) ? record.attachments.map(sanitizeAttachmentMeta) : [],
    created_at: toTs(record.created_at ?? record.updated_at),
    updated_at: toTs(record.updated_at ?? record.created_at),
  });
}

function sanitizePayment(input: unknown): ProjectContractPaymentRow {
  const record = obj(input);
  const uuid = trimText(record.uuid, 100);
  return {
    id: toRowId(record.id, uuid),
    uuid,
    payment_number: trimText(record.payment_number, 80),
    contract_uuid: trimText(record.contract_uuid, 100),
    contract_number: trimOrNull(record.contract_number, 80),
    contractor_name: trimOrNull(record.contractor_name, 255),
    project_id: toNullableId(record.project_id),
    project_uuid: trimOrNull(record.project_uuid, 100),
    project_name: trimOrNull(record.project_name, 255),
    amount: toMoney(record.amount),
    currency_code: normalizeCurrency(record.currency_code ?? "USD"),
    payment_date: toTs(record.payment_date),
    payment_method: trimOrNull(record.payment_method, 100),
    account_id: toNullableId(record.account_id),
    account_uuid: trimOrNull(record.account_uuid, 100),
    account_name: trimOrNull(record.account_name, 255),
    account_currency: trimOrNull(record.account_currency, 10),
    account_transaction_uuid: trimOrNull(record.account_transaction_uuid, 100),
    expense_uuid: trimOrNull(record.expense_uuid, 100),
    notes: trimOrNull(record.notes, 5000),
    status: String(record.status ?? "").trim().toLowerCase() === "void" ? "void" : "posted",
    created_at: toTs(record.created_at ?? record.updated_at),
    updated_at: toTs(record.updated_at ?? record.created_at),
  };
}

function toContractPayload(row: ProjectContractRow): Obj {
  return {
    contract_number: row.contract_number,
    contract_role: row.contract_role,
    parent_contract_uuid: row.parent_contract_uuid ?? null,
    project_id: row.project_id ?? null,
    project_uuid: row.project_uuid ?? null,
    township_id: row.township_id ?? null,
    township_uuid: row.township_uuid ?? null,
    apartment_id: row.apartment_id ?? null,
    apartment_uuid: row.apartment_uuid ?? null,
    contractor_id: row.contractor_id ?? null,
    contractor_uuid: row.contractor_uuid ?? null,
    contractor_name: row.contractor_name ?? null,
    scope_type: row.scope_type,
    scope_description: row.scope_description,
    contract_amount: row.contract_amount,
    currency_code: row.currency_code,
    retention_percent: row.retention_percent,
    advance_amount: row.advance_amount,
    progress_percent: row.progress_percent,
    status: row.status,
    start_date: row.start_date ? new Date(row.start_date).toISOString() : null,
    end_date: row.end_date ? new Date(row.end_date).toISOString() : null,
    notes: row.notes ?? null,
    attachments: (row.attachments ?? []).map((attachment) => ({
      id: attachment.id,
      file_name: attachment.file_name,
      file_type: attachment.file_type,
      file_size: attachment.file_size,
      created_at: attachment.created_at ? new Date(attachment.created_at).toISOString() : new Date().toISOString(),
    })),
  };
}

function toPaymentPayload(row: ProjectContractPaymentRow): Obj {
  return {
    contract_uuid: row.contract_uuid,
    payment_number: row.payment_number,
    amount: row.amount,
    currency_code: row.currency_code,
    payment_date: row.payment_date ? new Date(row.payment_date).toISOString() : new Date().toISOString(),
    payment_method: row.payment_method ?? "contractor_payment",
    account_id: row.account_id ?? null,
    account_uuid: row.account_uuid ?? null,
    notes: row.notes ?? null,
    status: row.status,
  };
}

async function buildContractLookups(input: ProjectContractInput): Promise<Partial<ProjectContractRow>> {
  const [project, township, apartment, contractor, parentContract] = await Promise.all([
    findProjectByLocalId(input.project_id),
    findTownshipByLocalId(input.township_id),
    findApartmentByLocalId(input.apartment_id),
    findVendorByLocalId(input.contractor_id),
    input.parent_contract_uuid ? db.project_contracts.get(String(input.parent_contract_uuid)) : Promise.resolve(undefined),
  ]);

  return {
    parent_contract_number: parentContract?.contract_number ?? null,
    project_id: project?.id ?? input.project_id ?? null,
    project_uuid: project?.uuid ?? null,
    project_name: project?.name ?? null,
    township_id: township?.id ?? input.township_id ?? null,
    township_uuid: township?.uuid ?? null,
    township_name: township?.name ?? null,
    apartment_id: apartment?.id ?? input.apartment_id ?? null,
    apartment_uuid: apartment?.uuid ?? null,
    apartment_code: apartment?.apartment_code ?? null,
    contractor_id: contractor?.id ?? input.contractor_id ?? null,
    contractor_uuid: contractor?.uuid ?? null,
    contractor_name: contractor?.name ?? trimText(input.contractor_name, 255),
  };
}

async function assertContractBusinessRules(params: {
  input: ProjectContractInput;
  lookup: Partial<ProjectContractRow>;
  amount: number;
  current?: ProjectContractRow | null;
}): Promise<void> {
  const role = normalizeContractRole(params.input.contract_role);
  const scopeType = normalizeScopeType(params.input.scope_type);
  const status = normalizeContractStatus(params.input.status ?? params.current?.status ?? "active");
  const contractorName = trimText(params.lookup.contractor_name, 255);

  if (scopeType === "township" && !params.lookup.township_id) {
    throw new Error("Township is required for township-scope contracts.");
  }
  if (scopeType === "apartment" && !params.lookup.apartment_id) {
    throw new Error("Apartment is required for apartment-scope contracts.");
  }
  if (params.current && params.amount < toMoney(params.current.paid_amount)) {
    throw new Error("Contract amount cannot be lower than the amount already paid.");
  }

  if (role === "subcontractor") {
    const parentUuid = trimText(params.input.parent_contract_uuid, 100);
    if (!parentUuid) {
      throw new Error("A subcontractor contract must be linked to a parent main contractor contract.");
    }

    const parent = await db.project_contracts.get(parentUuid);
    if (!parent || parent.contract_role !== "main_contractor") {
      throw new Error("Parent contract must be a main contractor contract.");
    }
    if (params.current?.uuid && parent.uuid === params.current.uuid) {
      throw new Error("A contract cannot be its own parent contract.");
    }
    if (Number(parent.project_id ?? 0) !== Number(params.lookup.project_id ?? 0)) {
      throw new Error("Parent contract must belong to the same project.");
    }
    if (parent.status === "terminated") {
      throw new Error("Parent contract cannot be terminated.");
    }
  }

  if (!["draft", "active", "paused"].includes(status)) {
    return;
  }

  const rows = await db.project_contracts.toArray();
  const duplicate = rows.some((row) => {
    if (params.current?.uuid && row.uuid === params.current.uuid) return false;
    if (!["draft", "active", "paused"].includes(row.status)) return false;
    if (Number(row.project_id ?? 0) !== Number(params.lookup.project_id ?? 0)) return false;
    if (row.scope_type !== scopeType) return false;

    const sameContractor = params.lookup.contractor_id
      ? Number(row.contractor_id ?? 0) === Number(params.lookup.contractor_id)
      : String(row.contractor_name ?? "").trim().toLowerCase() === contractorName.toLowerCase();
    if (!sameContractor) return false;

    if (scopeType === "township") {
      return Number(row.township_id ?? 0) === Number(params.lookup.township_id ?? 0);
    }
    if (scopeType === "apartment") {
      return Number(row.apartment_id ?? 0) === Number(params.lookup.apartment_id ?? 0);
    }

    return !row.township_id && !row.apartment_id;
  });

  if (duplicate) {
    throw new Error("An open contract already exists for this contractor, project, and scope.");
  }
}

async function syncContractPayable(contract: ProjectContractRow): Promise<void> {
  const payableUuid = `contract-payable-${contract.uuid}`;
  const status =
    contract.payable_amount <= 0 ? "paid" : contract.paid_amount > 0 ? "partial" : contract.status === "draft" ? "draft" : "pending";
  const row: ReceivablePayableRow = {
    uuid: payableUuid,
    entry_number: `PAY-${contract.contract_number}`,
    entry_type: "payable",
    person_company_name: contract.contractor_name || "Contractor",
    amount: toMoney(contract.payable_amount),
    currency_code: normalizeCurrency(contract.currency_code ?? "USD"),
    due_date: contract.end_date ?? contract.start_date ?? nowTs(),
    payment_status: status,
    notes: `Contract payable for ${contract.contract_number} (${contract.project_name || "Project"})`,
    created_at: contract.created_at ?? nowTs(),
    updated_at: nowTs(),
  };

  await db.receivable_payables.put(row);
}

async function recalcAndSaveContract(contractUuid: string): Promise<ProjectContractRow | null> {
  const contract = await db.project_contracts.get(contractUuid);
  if (!contract) return null;

  const payments = await db.project_contract_payments
    .where("contract_uuid")
    .equals(contractUuid)
    .filter((row) => row.status !== "void")
    .toArray();
  const paidAmount = payments.reduce((total, row) => total + Number(row.amount || 0), 0);
  const updated = recalcContract({ ...contract, updated_at: nowTs() }, paidAmount);

  await db.project_contracts.put(updated);
  await syncContractPayable(updated);
  return updated;
}

export async function projectContractsRetentionCleanup(): Promise<number> {
  const retentionDays = getOfflineModuleRetentionDays("project_contracts", RETENTION_DAYS);
  const cutoff = retentionDays <= 0 ? Date.now() : Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const pending = await db.sync_queue.where("entity").equals("project_contracts").toArray();
  const locked = new Set(pending.map((item) => item.uuid));
  const oldRows = await db.project_contracts.where("updated_at").below(cutoff).toArray();
  const removable = oldRows.filter((row) => !locked.has(row.uuid)).map((row) => row.uuid);
  if (removable.length) {
    await db.project_contracts.bulkDelete(removable);
    await db.receivable_payables.bulkDelete(removable.map((uuid) => `contract-payable-${uuid}`));
  }
  return removable.length;
}

export async function projectContractPaymentsRetentionCleanup(): Promise<number> {
  const retentionDays = getOfflineModuleRetentionDays("project_contract_payments", RETENTION_DAYS);
  const cutoff = retentionDays <= 0 ? Date.now() : Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const pending = await db.sync_queue.where("entity").equals("project_contract_payments").toArray();
  const locked = new Set(pending.map((item) => item.uuid));
  const oldRows = await db.project_contract_payments.where("updated_at").below(cutoff).toArray();
  const removable = oldRows.filter((row) => !locked.has(row.uuid)).map((row) => row.uuid);
  if (removable.length) {
    await db.project_contract_payments.bulkDelete(removable);
  }
  return removable.length;
}

async function projectContractsRetentionCleanupIfDue(): Promise<number> {
  const now = Date.now();
  const lastRun = lsNum(PROJECT_CONTRACTS_CLEANUP_KEY);
  if (lastRun !== null && now - lastRun < CLEANUP_INTERVAL_MS) return 0;
  const removed = await projectContractsRetentionCleanup();
  lsSet(PROJECT_CONTRACTS_CLEANUP_KEY, String(now));
  return removed;
}

async function projectContractPaymentsRetentionCleanupIfDue(): Promise<number> {
  const now = Date.now();
  const lastRun = lsNum(PROJECT_CONTRACT_PAYMENTS_CLEANUP_KEY);
  if (lastRun !== null && now - lastRun < CLEANUP_INTERVAL_MS) return 0;
  const removed = await projectContractPaymentsRetentionCleanup();
  lsSet(PROJECT_CONTRACT_PAYMENTS_CLEANUP_KEY, String(now));
  return removed;
}

export async function projectContractsPullToLocal(): Promise<{ pulled: number }> {
  if (!isOnline()) return { pulled: 0 };

  const cachedSince = lsGet(PROJECT_CONTRACTS_CURSOR_KEY);
  const localCount = await db.project_contracts.count();
  const since = localCount > 0 ? cachedSince : null;
  if (localCount === 0 && cachedSince) {
    lsRemove(PROJECT_CONTRACTS_CURSOR_KEY);
  }

  let page = 1;
  let pulled = 0;
  let serverTime = new Date().toISOString();

  while (true) {
    const response = await api.get("/api/project-contracts", {
      params: {
        offline: 1,
        page,
        per_page: PULL_PAGE_SIZE,
        ...(since ? { since } : {}),
      },
    });
    const rows: unknown[] = Array.isArray(response.data?.data) ? response.data.data : [];
    serverTime = String(response.data?.meta?.server_time ?? serverTime);

    if (rows.length) {
      const deleted = rows
        .filter(isDeletedRecord)
        .map((row: unknown) => trimText(obj(row).uuid, 100))
        .filter((uuid): uuid is string => Boolean(uuid));
      if (deleted.length) {
        await db.project_contracts.bulkDelete(deleted);
        await db.receivable_payables.bulkDelete(deleted.map((uuid) => `contract-payable-${uuid}`));
      }

      const activeRows: ProjectContractRow[] = rows.filter((row: unknown) => !isDeletedRecord(row)).map(sanitizeContract);
      if (activeRows.length) {
        await db.project_contracts.bulkPut(activeRows);
        for (const row of activeRows) {
          await syncContractPayable(row);
        }
      }
      pulled += rows.length;
    }

    if (!response.data?.meta?.has_more || rows.length === 0) break;
    page += 1;
  }

  lsSet(PROJECT_CONTRACTS_CURSOR_KEY, serverTime);
  await projectContractsRetentionCleanupIfDue();
  return { pulled };
}

export async function projectContractPaymentsPullToLocal(): Promise<{ pulled: number }> {
  if (!isOnline()) return { pulled: 0 };

  const cachedSince = lsGet(PROJECT_CONTRACT_PAYMENTS_CURSOR_KEY);
  const localCount = await db.project_contract_payments.count();
  const since = localCount > 0 ? cachedSince : null;
  if (localCount === 0 && cachedSince) {
    lsRemove(PROJECT_CONTRACT_PAYMENTS_CURSOR_KEY);
  }

  let page = 1;
  let pulled = 0;
  let serverTime = new Date().toISOString();
  const changedContracts = new Set<string>();

  while (true) {
    const response = await api.get("/api/project-contract-payments", {
      params: {
        offline: 1,
        page,
        per_page: PULL_PAGE_SIZE,
        ...(since ? { since } : {}),
      },
    });
    const rows: unknown[] = Array.isArray(response.data?.data) ? response.data.data : [];
    serverTime = String(response.data?.meta?.server_time ?? serverTime);

    if (rows.length) {
      const deleted = rows
        .filter(isDeletedRecord)
        .map((row: unknown) => trimText(obj(row).uuid, 100))
        .filter((uuid): uuid is string => Boolean(uuid));
      if (deleted.length) {
        const deletedRows = await db.project_contract_payments.bulkGet(deleted);
        deletedRows.forEach((row) => {
          if (row?.contract_uuid) changedContracts.add(row.contract_uuid);
        });
        await db.project_contract_payments.bulkDelete(deleted);
      }

      const activeRows: ProjectContractPaymentRow[] = rows
        .filter((row: unknown) => !isDeletedRecord(row))
        .map(sanitizePayment);
      if (activeRows.length) {
        await db.project_contract_payments.bulkPut(activeRows);
        activeRows.forEach((row) => {
          if (row.contract_uuid) changedContracts.add(row.contract_uuid);
        });
      }
      pulled += rows.length;
    }

    if (!response.data?.meta?.has_more || rows.length === 0) break;
    page += 1;
  }

  for (const contractUuid of changedContracts) {
    await recalcAndSaveContract(contractUuid);
  }

  lsSet(PROJECT_CONTRACT_PAYMENTS_CURSOR_KEY, serverTime);
  await projectContractPaymentsRetentionCleanupIfDue();
  return { pulled };
}

export async function projectContractsListLocal(query: ProjectContractQuery = {}): Promise<LocalPage<ProjectContractRow>> {
  await projectContractsRetentionCleanupIfDue();

  const search = (query.q ?? "").trim().toLowerCase();
  const rows = (await db.project_contracts.toArray())
    .filter((row) => !query.projectId || Number(row.project_id ?? 0) === Number(query.projectId))
    .filter((row) =>
      matchesSearch(
        [
          row.contract_number,
          row.contractor_name,
          row.project_name,
          row.township_name,
          row.apartment_code,
          row.scope_type,
          row.scope_description,
          row.status,
        ],
        search
      )
    )
    .sort((left, right) => Number(right.updated_at || 0) - Number(left.updated_at || 0));

  return paginate(rows, query);
}

export async function projectContractPaymentsListLocal(contractUuid?: string): Promise<ProjectContractPaymentRow[]> {
  await projectContractPaymentsRetentionCleanupIfDue();

  const rows = contractUuid
    ? await db.project_contract_payments.where("contract_uuid").equals(contractUuid).toArray()
    : await db.project_contract_payments.toArray();

  return rows.sort((left, right) => Number(right.payment_date || 0) - Number(left.payment_date || 0));
}

export async function projectContractCreate(input: ProjectContractInput): Promise<ProjectContractRow> {
  const amount = toMoney(input.contract_amount);
  if (!(amount > 0)) throw new Error("Contract amount must be greater than zero.");
  if (!trimText(input.scope_description, 5000)) throw new Error("Scope description is required.");

  const lookup = await buildContractLookups(input);
  const contractorName = trimText(lookup.contractor_name, 255);
  if (!contractorName) throw new Error("Contractor is required.");
  if (!lookup.project_id) throw new Error("Project is required.");
  await assertContractBusinessRules({ input, lookup, amount });

  const existingNumbers = new Set((await db.project_contracts.toArray()).map((row) => row.contract_number));
  const timestamp = nowTs();
  const row = recalcContract({
    uuid: makeUuid("contract"),
    contract_number: buildSequenceNumber("CNT", existingNumbers),
    contract_role: normalizeContractRole(input.contract_role),
    parent_contract_uuid: trimOrNull(input.parent_contract_uuid, 100),
    parent_contract_number: lookup.parent_contract_number ?? null,
    project_id: lookup.project_id ?? null,
    project_uuid: lookup.project_uuid ?? null,
    project_name: lookup.project_name ?? null,
    township_id: lookup.township_id ?? null,
    township_uuid: lookup.township_uuid ?? null,
    township_name: lookup.township_name ?? null,
    apartment_id: lookup.apartment_id ?? null,
    apartment_uuid: lookup.apartment_uuid ?? null,
    apartment_code: lookup.apartment_code ?? null,
    contractor_id: lookup.contractor_id ?? null,
    contractor_uuid: lookup.contractor_uuid ?? null,
    contractor_name: contractorName,
    scope_type: normalizeScopeType(input.scope_type),
    scope_description: trimText(input.scope_description, 5000),
    contract_amount: amount,
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    retention_percent: toPercent(input.retention_percent),
    advance_amount: toMoney(input.advance_amount),
    paid_amount: 0,
    payable_amount: amount,
    progress_percent: toPercent(input.progress_percent),
    status: normalizeContractStatus(input.status ?? "active"),
    start_date: toNullableTs(input.start_date),
    end_date: toNullableTs(input.end_date),
    notes: trimOrNull(input.notes, 5000),
    attachments: Array.isArray(input.attachments) ? input.attachments.map(attachmentFromFile) : [],
    created_at: timestamp,
    updated_at: timestamp,
  });

  await db.transaction("rw", db.project_contracts, db.receivable_payables, async () => {
    await db.project_contracts.put(row);
    await syncContractPayable(row);
  });

  if (isOnline()) {
    try {
      const response = await api.post("/api/project-contracts", { uuid: row.uuid, ...toContractPayload(row) });
      const remote = sanitizeContract(response.data?.data);
      await db.transaction("rw", db.project_contracts, db.receivable_payables, async () => {
        await db.project_contracts.put({ ...remote, attachments: row.attachments ?? remote.attachments ?? [] });
        await syncContractPayable({ ...remote, attachments: row.attachments ?? remote.attachments ?? [] });
      });
      emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contracts", action: "create", uuid: row.uuid });
      return { ...remote, attachments: row.attachments ?? remote.attachments ?? [] };
    } catch (error) {
      if (isValidationError(getApiStatus(error))) {
        await db.transaction("rw", db.project_contracts, db.receivable_payables, async () => {
          await db.project_contracts.delete(row.uuid);
          await db.receivable_payables.delete(`contract-payable-${row.uuid}`);
        });
        throw new Error(getApiErrorMessage(error));
      }
      notifyInfo("Project contract saved locally and will sync when the server is reachable.");
    }
  }

  await enqueueSync({
    entity: "project_contracts",
    uuid: row.uuid,
    action: "create",
    payload: toContractPayload(row),
  });
  emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contracts", action: "create", uuid: row.uuid });
  return row;
}

export async function projectContractUpdate(uuid: string, input: ProjectContractInput): Promise<ProjectContractRow> {
  const existing = await db.project_contracts.get(uuid);
  if (!existing) throw new Error("Project contract not found.");

  const amount = toMoney(input.contract_amount);
  if (!(amount > 0)) throw new Error("Contract amount must be greater than zero.");
  if (!trimText(input.scope_description, 5000)) throw new Error("Scope description is required.");

  const lookup = await buildContractLookups(input);
  const contractorName = trimText(lookup.contractor_name, 255);
  if (!contractorName) throw new Error("Contractor is required.");
  if (!lookup.project_id) throw new Error("Project is required.");
  await assertContractBusinessRules({ input, lookup, amount, current: existing });

  const updated = recalcContract({
    ...existing,
    contract_role: normalizeContractRole(input.contract_role),
    parent_contract_uuid: trimOrNull(input.parent_contract_uuid, 100),
    parent_contract_number: lookup.parent_contract_number ?? null,
    project_id: lookup.project_id ?? null,
    project_uuid: lookup.project_uuid ?? null,
    project_name: lookup.project_name ?? null,
    township_id: lookup.township_id ?? null,
    township_uuid: lookup.township_uuid ?? null,
    township_name: lookup.township_name ?? null,
    apartment_id: lookup.apartment_id ?? null,
    apartment_uuid: lookup.apartment_uuid ?? null,
    apartment_code: lookup.apartment_code ?? null,
    contractor_id: lookup.contractor_id ?? null,
    contractor_uuid: lookup.contractor_uuid ?? null,
    contractor_name: contractorName,
    scope_type: normalizeScopeType(input.scope_type),
    scope_description: trimText(input.scope_description, 5000),
    contract_amount: amount,
    currency_code: normalizeCurrency(input.currency_code ?? existing.currency_code ?? "USD"),
    retention_percent: toPercent(input.retention_percent),
    advance_amount: toMoney(input.advance_amount),
    progress_percent: toPercent(input.progress_percent),
    status: normalizeContractStatus(input.status ?? existing.status),
    start_date: toNullableTs(input.start_date),
    end_date: toNullableTs(input.end_date),
    notes: trimOrNull(input.notes, 5000),
    attachments: [
      ...(Array.isArray(existing.attachments) ? existing.attachments : []),
      ...(Array.isArray(input.attachments) ? input.attachments.map(attachmentFromFile) : []),
    ],
    updated_at: nowTs(),
  });

  await db.transaction("rw", db.project_contracts, db.receivable_payables, async () => {
    await db.project_contracts.put(updated);
    await syncContractPayable(updated);
  });

  if (isOnline()) {
    try {
      const response = await api.put(`/api/project-contracts/${encodeURIComponent(uuid)}`, toContractPayload(updated));
      const remote = sanitizeContract(response.data?.data);
      const merged = { ...remote, attachments: updated.attachments ?? remote.attachments ?? [] };
      await db.transaction("rw", db.project_contracts, db.receivable_payables, async () => {
        await db.project_contracts.put(merged);
        await syncContractPayable(merged);
      });
      emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contracts", action: "update", uuid });
      return merged;
    } catch (error) {
      if (isValidationError(getApiStatus(error))) {
        await db.transaction("rw", db.project_contracts, db.receivable_payables, async () => {
          await db.project_contracts.put(existing);
          await syncContractPayable(existing);
        });
        throw new Error(getApiErrorMessage(error));
      }
      notifyInfo("Project contract update saved locally and will sync when the server is reachable.");
    }
  }

  await enqueueSync({
    entity: "project_contracts",
    uuid,
    action: "update",
    payload: toContractPayload(updated),
    rollbackSnapshot: existing,
  });
  emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contracts", action: "update", uuid });
  return updated;
}

export async function projectContractDelete(uuid: string): Promise<void> {
  const existing = await db.project_contracts.get(uuid);
  const paymentCount = await db.project_contract_payments.where("contract_uuid").equals(uuid).count();
  if (paymentCount > 0) {
    throw new Error("This contract already has payment history. Mark it terminated instead.");
  }

  let shouldQueue = !isOnline();
  if (isOnline()) {
    try {
      await api.delete(`/api/project-contracts/${encodeURIComponent(uuid)}`);
    } catch (error) {
      if (isValidationError(getApiStatus(error))) {
        throw new Error(getApiErrorMessage(error));
      }
      shouldQueue = true;
      notifyInfo("Project contract deletion saved locally and will sync when the server is reachable.");
    }
  }

  await db.transaction("rw", db.project_contracts, db.receivable_payables, async () => {
    await db.project_contracts.delete(uuid);
    await db.receivable_payables.delete(`contract-payable-${uuid}`);
  });

  if (shouldQueue) {
    await enqueueSync({
      entity: "project_contracts",
      uuid,
      action: "delete",
      payload: existing ? toContractPayload(existing) : {},
      rollbackSnapshot: existing ?? null,
    });
  }
  emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contracts", action: "delete", uuid });
}

export async function projectContractPaymentCreate(input: ProjectContractPaymentInput): Promise<ProjectContractPaymentRow> {
  const contract = await db.project_contracts.get(input.contract_uuid);
  if (!contract) throw new Error("Project contract not found.");
  if (contract.status !== "active") throw new Error("Only active project contracts can receive payments.");

  const amount = toMoney(input.amount);
  if (!(amount > 0)) throw new Error("Payment amount must be greater than zero.");
  if (amount > toMoney(contract.payable_amount)) throw new Error("Payment amount cannot exceed remaining payable.");

  const account = await findAccountByLocalId(input.account_id);
  if (!account) throw new Error("Payment account is required.");
  if (String(account.status ?? "").trim().toLowerCase() !== "active") {
    throw new Error("Selected payment account is inactive.");
  }

  const currency = normalizeCurrency(input.currency_code ?? contract.currency_code ?? "USD");
  const accountCurrency = normalizeCurrency(account.currency ?? "USD");
  if (currency !== accountCurrency) {
    throw new Error("Payment currency must match the selected account currency in offline mode.");
  }

  const existingNumbers = new Set((await db.project_contract_payments.toArray()).map((row) => row.payment_number));
  const timestamp = nowTs();
  const paymentUuid = makeUuid("contract-payment");
  const paymentNumber = buildSequenceNumber("CPAY", existingNumbers);
  const paymentDate = toTs(input.payment_date, timestamp);
  const transactionUuid = `contract-account-tx-${paymentUuid}`;
  const expenseUuid = `contract-expense-${paymentUuid}`;

  const payment: ProjectContractPaymentRow = {
    uuid: paymentUuid,
    payment_number: paymentNumber,
    contract_uuid: contract.uuid,
    contract_number: contract.contract_number,
    contractor_name: contract.contractor_name,
    project_id: contract.project_id ?? null,
    project_uuid: contract.project_uuid ?? null,
    project_name: contract.project_name ?? null,
    amount,
    currency_code: currency,
    payment_date: paymentDate,
    payment_method: trimOrNull(input.payment_method, 100) ?? "contractor_payment",
    account_id: account.id ?? null,
    account_uuid: account.uuid,
    account_name: account.name,
    account_currency: account.currency,
    account_transaction_uuid: transactionUuid,
    expense_uuid: expenseUuid,
    notes: trimOrNull(input.notes, 5000),
    status: "posted",
    created_at: timestamp,
    updated_at: timestamp,
  };

  const accountTransaction: AccountTransactionRow = {
    id: deriveIdFromUuid(transactionUuid),
    uuid: transactionUuid,
    account_id: Number(account.id ?? 0),
    account_uuid: account.uuid,
    account_name: account.name,
    account_currency: account.currency,
    direction: "out",
    amount,
    currency_code: currency,
    exchange_rate_snapshot: 1,
    amount_usd: currency === "USD" ? amount : null,
    module: "project_contracts",
    reference_type: "contractor_contract_payment",
    reference_uuid: payment.uuid,
    description: `Contractor payment ${payment.payment_number} for ${contract.contract_number}`,
    payment_method: payment.payment_method,
    transaction_date: paymentDate,
    status: "posted",
    metadata: {
      local_preview: true,
      project_contract_uuid: contract.uuid,
      project_contract_payment_uuid: payment.uuid,
      project_uuid: contract.project_uuid ?? null,
      contractor_name: contract.contractor_name,
    },
    created_at: timestamp,
    updated_at: timestamp,
  };

  const expense: ExpenseRow = {
    uuid: expenseUuid,
    expense_number: `EXP-${payment.payment_number}`,
    expense_date: paymentDate,
    amount,
    currency_code: currency,
    expense_category_uuid: null,
    expense_category_name: CONTRACTOR_EXPENSE_CATEGORY,
    expense_description: `Contractor payment for ${contract.contract_number}: ${contract.scope_description}`,
    money_recipient: contract.contractor_name,
    payment_status: "recorded",
    attachments: [],
    created_at: timestamp,
    updated_at: timestamp,
  };

  await db.transaction(
    "rw",
    [db.project_contract_payments, db.project_contracts, db.account_transactions, db.expenses, db.receivable_payables],
    async () => {
      await db.project_contract_payments.put(payment);
      await db.account_transactions.put(accountTransaction);
      await db.expenses.put(expense);
      await recalcAndSaveContract(contract.uuid);
    }
  );

  if (isOnline()) {
    try {
      const response = await api.post(`/api/project-contracts/${encodeURIComponent(contract.uuid)}/payments`, {
        uuid: payment.uuid,
        ...toPaymentPayload(payment),
      });
      const remote = sanitizePayment(response.data?.data);
      await db.project_contract_payments.put({
        ...remote,
        expense_uuid: payment.expense_uuid,
      });
      await recalcAndSaveContract(contract.uuid);
      emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contract_payments", action: "create", uuid: payment.uuid });
      emitAppEvent("finance-ops:changed", { entity: "contractor_payment", action: "create", uuid: payment.uuid });
      return { ...remote, expense_uuid: payment.expense_uuid };
    } catch (error) {
      if (isValidationError(getApiStatus(error))) {
        await db.transaction(
          "rw",
          [db.project_contract_payments, db.project_contracts, db.account_transactions, db.expenses, db.receivable_payables],
          async () => {
            await db.project_contract_payments.delete(payment.uuid);
            await db.account_transactions.delete(transactionUuid);
            await db.expenses.delete(expenseUuid);
            await recalcAndSaveContract(contract.uuid);
          }
        );
        throw new Error(getApiErrorMessage(error));
      }
      notifyInfo("Contractor payment saved locally and will sync when the server is reachable.");
    }
  }

  await enqueueSync({
    entity: "project_contract_payments",
    uuid: payment.uuid,
    action: "create",
    payload: toPaymentPayload(payment),
  });
  emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contract_payments", action: "create", uuid: payment.uuid });
  emitAppEvent("finance-ops:changed", { entity: "contractor_payment", action: "create", uuid: payment.uuid });
  return payment;
}

export async function projectContractPaymentVoid(uuid: string): Promise<void> {
  const payment = await db.project_contract_payments.get(uuid);
  if (!payment || payment.status === "void") return;

  let shouldQueue = !isOnline();
  if (isOnline()) {
    try {
      await api.post(`/api/project-contract-payments/${encodeURIComponent(uuid)}/void`);
    } catch (error) {
      if (isValidationError(getApiStatus(error))) {
        throw new Error(getApiErrorMessage(error));
      }
      shouldQueue = true;
      notifyInfo("Contractor payment void saved locally and will sync when the server is reachable.");
    }
  }

  await db.transaction(
    "rw",
    [db.project_contract_payments, db.project_contracts, db.account_transactions, db.expenses, db.receivable_payables],
    async () => {
      await db.project_contract_payments.put({ ...payment, status: "void", updated_at: nowTs() });
      if (payment.account_transaction_uuid) {
        await db.account_transactions.delete(payment.account_transaction_uuid);
      }
      if (payment.expense_uuid) {
        await db.expenses.delete(payment.expense_uuid);
      }
      await recalcAndSaveContract(payment.contract_uuid);
    }
  );

  if (shouldQueue) {
    await enqueueSync({
      entity: "project_contract_payments",
      uuid,
      action: "update",
      payload: { ...toPaymentPayload(payment), status: "void" },
      rollbackSnapshot: payment,
    });
  }

  emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contract_payments", action: "void", uuid });
  emitAppEvent("finance-ops:changed", { entity: "contractor_payment", action: "void", uuid });
}

export async function projectContractAttachmentDelete(contractUuid: string, attachmentId: string): Promise<ProjectContractRow> {
  const contract = await db.project_contracts.get(contractUuid);
  if (!contract) throw new Error("Project contract not found.");

  const updated = {
    ...contract,
    attachments: (contract.attachments ?? []).filter((attachment) => attachment.id !== attachmentId),
    updated_at: nowTs(),
  };
  await db.project_contracts.put(updated);

  if (isOnline()) {
    try {
      await api.put(`/api/project-contracts/${encodeURIComponent(contractUuid)}`, toContractPayload(updated));
    } catch (error) {
      if (isValidationError(getApiStatus(error))) {
        throw new Error(getApiErrorMessage(error));
      }
      await enqueueSync({
        entity: "project_contracts",
        uuid: contractUuid,
        action: "update",
        payload: toContractPayload(updated),
        rollbackSnapshot: contract,
      });
    }
  } else {
    await enqueueSync({
      entity: "project_contracts",
      uuid: contractUuid,
      action: "update",
      payload: toContractPayload(updated),
      rollbackSnapshot: contract,
    });
  }

  emitAppEvent(PROJECT_CONTRACTS_EVENT, { entity: "project_contracts", action: "attachment-delete", uuid: contractUuid });
  return updated;
}
