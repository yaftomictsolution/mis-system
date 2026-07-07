"use client";

import {
  db,
  type ExpenseCategoryRow,
  type ExpenseRow,
  type OfflineFileAttachmentRow,
  type ReceivablePayableRow,
} from "@/db/localDB";
import { emitAppEvent } from "@/lib/appEvents";
import { normalizeCurrency, roundMoney, type SupportedCurrency } from "@/lib/currency";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 200;
const CHANGE_EVENT = "finance-ops:changed";

const DEFAULT_EXPENSE_CATEGORIES = [
  { name: "Salaries", description: "Recurring employee salary and wage expenses." },
  { name: "Office Rent", description: "Monthly or periodic office and branch rent payments." },
  { name: "Electricity", description: "Utility payments related to electrical service." },
  { name: "Internet", description: "Internet, connectivity, and communication subscriptions." },
  { name: "Transportation", description: "Transport, fuel, and movement-related operating costs." },
  { name: "Equipment Purchase", description: "Tools, devices, furniture, and office equipment purchases." },
  { name: "Other Expenses", description: "Any valid operating expense outside the standard categories." },
] as const;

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
};

export type ExpenseInput = {
  expense_date: number | string;
  amount: number;
  currency_code?: SupportedCurrency | string | null;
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

function sanitizeExpenseCategory(input: ExpenseCategoryRow): ExpenseCategoryRow {
  return {
    uuid: trimText(input.uuid, 100),
    name: trimText(input.name, 120),
    description: trimOrNull(input.description, 2000),
    is_active: Boolean(input.is_active),
    created_at: Number(input.created_at ?? nowTs()),
    updated_at: Number(input.updated_at ?? nowTs()),
  };
}

function sanitizeExpense(input: ExpenseRow): ExpenseRow {
  return {
    uuid: trimText(input.uuid, 100),
    expense_number: trimText(input.expense_number, 120),
    expense_date: toTimestamp(input.expense_date),
    amount: toMoney(input.amount),
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    expense_category_uuid: trimOrNull(input.expense_category_uuid, 100),
    expense_category_name: trimOrNull(input.expense_category_name, 160),
    expense_description: trimOrNull(input.expense_description, 5000),
    money_recipient: trimText(input.money_recipient, 255),
    payment_status: normalizeStatus(input.payment_status, "recorded"),
    attachments: Array.isArray(input.attachments)
      ? input.attachments.map((attachment) => ({
          id: trimText(attachment.id, 100),
          file_name: trimText(attachment.file_name, 255),
          file_type: trimText(attachment.file_type, 120),
          file_size: Number(attachment.file_size || 0),
          file_blob: attachment.file_blob,
          created_at: Number(attachment.created_at ?? nowTs()),
        }))
      : [],
    created_at: Number(input.created_at ?? nowTs()),
    updated_at: Number(input.updated_at ?? nowTs()),
  };
}

function sanitizeReceivablePayable(input: ReceivablePayableRow): ReceivablePayableRow {
  return {
    uuid: trimText(input.uuid, 100),
    entry_number: trimText(input.entry_number, 120),
    entry_type: input.entry_type === "receivable" ? "receivable" : "payable",
    person_company_name: trimText(input.person_company_name, 255),
    amount: toMoney(input.amount),
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    due_date: toTimestamp(input.due_date),
    payment_status: normalizeStatus(input.payment_status, "pending"),
    notes: trimOrNull(input.notes, 5000),
    created_at: Number(input.created_at ?? nowTs()),
    updated_at: Number(input.updated_at ?? nowTs()),
  };
}

export async function ensureDefaultExpenseCategories(): Promise<ExpenseCategoryRow[]> {
  const existing = await db.expense_categories.toArray();
  if (existing.length > 0) {
    return existing
      .map(sanitizeExpenseCategory)
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  const timestamp = nowTs();
  const rows = DEFAULT_EXPENSE_CATEGORIES.map((item) =>
    sanitizeExpenseCategory({
      uuid: makeUuid(),
      name: item.name,
      description: item.description,
      is_active: true,
      created_at: timestamp,
      updated_at: timestamp,
    })
  );

  await db.expense_categories.bulkPut(rows);
  emitAppEvent(CHANGE_EVENT, { entity: "expense_categories", action: "seed" });
  return rows;
}

export async function expenseCategoryListLocal(query: FinanceLocalQuery = {}): Promise<FinanceLocalPage<ExpenseCategoryRow>> {
  await ensureDefaultExpenseCategories();
  const rows = (await db.expense_categories.toArray())
    .map(sanitizeExpenseCategory)
    .filter((row) => matchesSearch([row.name, row.description, row.is_active ? "active" : "inactive"], query.q ?? ""))
    .sort((left, right) => left.name.localeCompare(right.name));

  return paginate(rows, query);
}

export async function expenseCategoryCreate(input: ExpenseCategoryInput): Promise<ExpenseCategoryRow> {
  const name = trimText(input.name, 120);
  if (!name) {
    throw new Error("Expense category name is required.");
  }

  const existing = await db.expense_categories.toArray();
  const duplicate = existing.find((row) => row.name.trim().toLowerCase() === name.toLowerCase());
  if (duplicate) {
    throw new Error("An expense category with this name already exists.");
  }

  const timestamp = nowTs();
  const row = sanitizeExpenseCategory({
    uuid: makeUuid(),
    name,
    description: trimOrNull(input.description, 2000),
    is_active: input.is_active !== false,
    created_at: timestamp,
    updated_at: timestamp,
  });

  await db.expense_categories.put(row);
  emitAppEvent(CHANGE_EVENT, { entity: "expense_categories", action: "create", uuid: row.uuid });
  return row;
}

export async function expenseCategoryUpdate(uuid: string, input: ExpenseCategoryInput): Promise<ExpenseCategoryRow> {
  const existing = await db.expense_categories.get(uuid);
  if (!existing) {
    throw new Error("Expense category not found.");
  }

  const name = trimText(input.name, 120);
  if (!name) {
    throw new Error("Expense category name is required.");
  }

  const duplicate = (await db.expense_categories.toArray()).find(
    (row) => row.uuid !== uuid && row.name.trim().toLowerCase() === name.toLowerCase()
  );
  if (duplicate) {
    throw new Error("An expense category with this name already exists.");
  }

  const updated = sanitizeExpenseCategory({
    ...existing,
    name,
    description: trimOrNull(input.description, 2000),
    is_active: input.is_active !== false,
    updated_at: nowTs(),
  });

  await db.expense_categories.put(updated);

  const linkedExpenses = await db.expenses.where("expense_category_uuid").equals(uuid).toArray();
  if (linkedExpenses.length > 0) {
    await db.expenses.bulkPut(
      linkedExpenses.map((row) =>
        sanitizeExpense({
          ...row,
          expense_category_name: updated.name,
          updated_at: nowTs(),
        })
      )
    );
  }

  emitAppEvent(CHANGE_EVENT, { entity: "expense_categories", action: "update", uuid });
  return updated;
}

export async function expenseCategoryDelete(uuid: string): Promise<void> {
  const linkedCount = await db.expenses.where("expense_category_uuid").equals(uuid).count();
  if (linkedCount > 0) {
    throw new Error("This category is already used by one or more expense records.");
  }

  await db.expense_categories.delete(uuid);
  emitAppEvent(CHANGE_EVENT, { entity: "expense_categories", action: "delete", uuid });
}

export async function expenseListLocal(query: FinanceLocalQuery = {}): Promise<FinanceLocalPage<ExpenseRow>> {
  await ensureDefaultExpenseCategories();
  const rows = (await db.expenses.toArray())
    .map(sanitizeExpense)
    .filter((row) =>
      matchesSearch(
        [
          row.expense_number,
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
  const expenseNumbers = new Set((await db.expenses.toArray()).map((row) => trimText(row.expense_number, 120)).filter(Boolean));
  const timestamp = nowTs();
  const row = sanitizeExpense({
    uuid: makeUuid(),
    expense_number: buildSequenceNumber("EXP", expenseNumbers),
    expense_date: toTimestamp(input.expense_date, timestamp),
    amount,
    currency_code: normalizeCurrency(input.currency_code ?? "USD"),
    expense_category_uuid: category?.uuid ?? categoryUuid,
    expense_category_name: category?.name ?? trimOrNull(input.expense_category_name, 160),
    expense_description: trimOrNull(input.expense_description, 5000),
    money_recipient: moneyRecipient,
    payment_status: normalizeStatus(input.payment_status, "recorded"),
    attachments: Array.isArray(input.attachments) ? input.attachments.map(attachmentFromFile) : [],
    created_at: timestamp,
    updated_at: timestamp,
  });

  await db.expenses.put(row);
  emitAppEvent(CHANGE_EVENT, { entity: "expenses", action: "create", uuid: row.uuid });
  return row;
}

export async function expenseUpdate(uuid: string, input: ExpenseInput): Promise<ExpenseRow> {
  const existing = await db.expenses.get(uuid);
  if (!existing) {
    throw new Error("Expense record not found.");
  }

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

  const updated = sanitizeExpense({
    ...existing,
    expense_date: toTimestamp(input.expense_date, existing.expense_date),
    amount,
    currency_code: normalizeCurrency(input.currency_code ?? existing.currency_code ?? "USD"),
    expense_category_uuid: category?.uuid ?? categoryUuid,
    expense_category_name: category?.name ?? trimOrNull(input.expense_category_name ?? existing.expense_category_name, 160),
    expense_description: trimOrNull(input.expense_description, 5000),
    money_recipient: moneyRecipient,
    payment_status: normalizeStatus(input.payment_status ?? existing.payment_status, "recorded"),
    attachments: [
      ...(Array.isArray(existing.attachments) ? existing.attachments : []),
      ...(Array.isArray(input.attachments) ? input.attachments.map(attachmentFromFile) : []),
    ],
    updated_at: nowTs(),
  });

  await db.expenses.put(updated);
  emitAppEvent(CHANGE_EVENT, { entity: "expenses", action: "update", uuid });
  return updated;
}

export async function expenseDelete(uuid: string): Promise<void> {
  await db.expenses.delete(uuid);
  emitAppEvent(CHANGE_EVENT, { entity: "expenses", action: "delete", uuid });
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

  await db.receivable_payables.put(row);
  emitAppEvent(CHANGE_EVENT, { entity: "receivable_payables", action: "create", uuid: row.uuid });
  return row;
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
  emitAppEvent(CHANGE_EVENT, { entity: "receivable_payables", action: "update", uuid });
  return updated;
}

export async function receivablePayableDelete(uuid: string): Promise<void> {
  await db.receivable_payables.delete(uuid);
  emitAppEvent(CHANGE_EVENT, { entity: "receivable_payables", action: "delete", uuid });
}
