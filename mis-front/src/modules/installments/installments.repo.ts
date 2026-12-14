import { db, type AccountRow, type AccountTransactionRow, type ApartmentSaleRow, type InstallmentRow } from "@/db/localDB";
import { api } from "@/lib/api";
import { emitAppEvent } from "@/lib/appEvents";
import { convertUsdToCurrency, normalizeCurrency, roundMoney, type SupportedCurrency } from "@/lib/currency";
import { notifyError, notifyInfo, notifySuccess } from "@/lib/notify";
import { accountTransactionsPullToLocal, accountsPullToLocal } from "@/modules/accounts/accounts.repo";
import { getOfflineModuleRetentionDays } from "@/modules/offline-policy/offline-policy.repo";
import { enqueueSync } from "@/sync/queue";
import { apartmentSaleFinancialRecalculateForSaleUuid } from "../apartment-sale-financials/apartment-sale-financials.repo";

const RETENTION_DAYS = 180;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;
const PULL_PAGE_SIZE = 200;
const CURSOR_KEY = "installments_sync_cursor_v2";
const CLEANUP_KEY = "installments_last_cleanup_ms";

type Obj = Record<string, unknown>;

export type InstallmentsLocalQuery = {
  page?: number;
  pageSize?: number;
  q?: string;
  saleUuid?: string;
  saleId?: string;
  status?: string;
};

export type InstallmentsLocalPage = {
  items: InstallmentRow[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
};

export type InstallmentPayInput = {
  amount: number;
  paid_date?: string;
  account_id: number;
  payment_method?: string;
  reference_no?: string;
  notes?: string;
};

const isOnline = () => typeof navigator !== "undefined" && navigator.onLine;
const asObj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});

function emitInstallmentsChanged(payload?: { saleUuid?: string; installmentUuid?: string }): void {
  emitAppEvent("installments:changed", {
    saleUuid: payload?.saleUuid ?? null,
    installmentUuid: payload?.installmentUuid ?? null,
  });
}

function toTs(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const parsed = Date.parse(String(v ?? ""));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function toAmount(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : Number(n.toFixed(2));
}

function toPositiveInt(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.trunc(n));
}

function normalizeStatus(v: unknown): string {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "paid" || s === "overdue" || s === "cancelled") return s;
  return "pending";
}

function normalizeSaleStatus(v: unknown): string {
  return String(v ?? "").trim().toLowerCase();
}

function toIsoDate(v: unknown): string {
  const d = new Date(typeof v === "number" ? v : Date.parse(String(v ?? "")));
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

async function getAccountById(accountId: number): Promise<AccountRow | undefined> {
  if (accountId <= 0) return undefined;
  return db.accounts.filter((row) => Number(row.id) === accountId).first();
}

async function getActiveUsdToAfnRate(): Promise<number | null> {
  const rows = await db.exchange_rates
    .filter((row) => {
      const base = String(row.base_currency ?? "").trim().toUpperCase();
      const quote = String(row.quote_currency ?? "").trim().toUpperCase();
      return row.is_active && base === "USD" && quote === "AFN";
    })
    .toArray();
  const [active] = rows.sort((left, right) => {
    const leftDate = Number(left.effective_date ?? left.updated_at ?? 0);
    const rightDate = Number(right.effective_date ?? right.updated_at ?? 0);
    return rightDate - leftDate;
  });
  const rate = Number(active?.rate ?? 0);
  return Number.isFinite(rate) && rate > 1 ? rate : null;
}

async function assertLocalPaymentPreviewReady(accountId: number): Promise<AccountRow> {
  const account = await getAccountById(accountId);
  if (!account) {
    throw new Error("Selected payment account is not available offline. Sync accounts before recording offline payments.");
  }
  if (normalizeCurrency(account.currency) === "AFN" && !(await getActiveUsdToAfnRate())) {
    throw new Error("No active USD to AFN exchange rate is cached. Sync exchange rates or create today's official rate first.");
  }
  return account;
}

async function createLocalPaymentPreview(input: {
  installment: InstallmentRow;
  accountId: number;
  amountUsd: number;
  paidDateTs: number;
  paymentUuid: string;
  paymentMethod?: string;
  referenceNo?: string;
  notes?: string;
}): Promise<AccountTransactionRow> {
  const account = await getAccountById(input.accountId);
  if (!account) {
    throw new Error("Selected payment account is not available offline. Sync accounts before recording offline payments.");
  }

  const accountCurrency = normalizeCurrency(account.currency) as SupportedCurrency;
  const rate = accountCurrency === "AFN" ? await getActiveUsdToAfnRate() : 1;
  const accountAmount = convertUsdToCurrency(input.amountUsd, accountCurrency, rate);
  if (accountAmount === null) {
    throw new Error("No active USD to AFN exchange rate is cached. Sync exchange rates or create today's official rate first.");
  }

  const now = Date.now();
  const row: AccountTransactionRow = {
    uuid: `local-ledger-${input.paymentUuid}`,
    account_id: input.accountId,
    account_uuid: account.uuid,
    account_name: account.name,
    account_currency: accountCurrency,
    direction: "in",
    amount: roundMoney(accountAmount),
    currency_code: accountCurrency,
    exchange_rate_snapshot: accountCurrency === "USD" ? 1 : rate,
    amount_usd: roundMoney(input.amountUsd),
    module: "sales",
    reference_type: "installment_payment",
    reference_uuid: input.paymentUuid,
    description: `Offline installment payment for sale ${input.installment.sale_id || input.installment.sale_uuid || input.installment.apartment_sale_id} installment #${input.installment.installment_no}`,
    payment_method: String(input.paymentMethod ?? "cash").trim() || "cash",
    transaction_date: input.paidDateTs,
    status: "posted",
    reversal_of_id: null,
    metadata: {
      local_preview: true,
      payment_uuid: input.paymentUuid,
      installment_uuid: input.installment.uuid,
      apartment_sale_uuid: input.installment.sale_uuid ?? null,
      sale_id: input.installment.sale_id ?? null,
      reference_no: input.referenceNo || null,
      notes: input.notes || null,
    },
    created_at: now,
    updated_at: now,
  };

  await db.account_transactions.put(row);
  emitAppEvent("accounts:changed", { accountId: input.accountId, referenceUuid: input.paymentUuid });
  return row;
}

function deriveStatus(row: InstallmentRow): string {
  if (row.paid_amount >= row.amount) return "paid";
  if (new Date(row.due_date).getTime() < new Date(new Date().toISOString().slice(0, 10)).getTime()) return "overdue";
  return "pending";
}

function sanitizeInstallment(input: unknown): InstallmentRow {
  const r = asObj(input);
  const idNum = Number(r.id);
  const amount = toAmount(r.amount);
  const paidAmount = toAmount(r.paid_amount);
  const remainingAmount =
    r.remaining_amount === undefined || r.remaining_amount === null
      ? Math.max(0, Number((amount - paidAmount).toFixed(2)))
      : toAmount(r.remaining_amount);

  return {
    id: Number.isFinite(idNum) && idNum > 0 ? Math.trunc(idNum) : undefined,
    uuid: String(r.uuid ?? ""),
    sale_id: String(r.sale_id ?? "").trim(),
    apartment_sale_id: toPositiveInt(r.apartment_sale_id),
    installment_no: Math.max(1, toPositiveInt(r.installment_no)),
    amount,
    due_date: toTs(r.due_date),
    paid_amount: paidAmount,
    paid_date:
      r.paid_date === null || r.paid_date === undefined || String(r.paid_date).trim() === ""
        ? null
        : toTs(r.paid_date),
    remaining_amount: remainingAmount,
    status: normalizeStatus(r.status),
    sale_uuid: String(r.sale_uuid ?? ""),
    apartment_id: toPositiveInt(r.apartment_id),
    customer_id: toPositiveInt(r.customer_id),
    sale_status: String(r.sale_status ?? ""),
    local_only: Boolean(r.local_only),
    updated_at: toTs(r.updated_at ?? r.server_updated_at),
    created_at: toTs(r.created_at ?? r.updated_at ?? r.server_updated_at),
  };
}

function isDeletedRecord(input: unknown): boolean {
  const r = asObj(input);
  return r.deleted_at !== null && r.deleted_at !== undefined && String(r.deleted_at).trim() !== "";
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

const isValidationError = (status?: number) => status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;

async function removeLatestQueueItem(uuid: string, action: "create" | "update"): Promise<void> {
  const items = await db.sync_queue.where("uuid").equals(uuid).toArray();
  const target = items
    .filter((item) => item.entity === "installments" && item.action === action)
    .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0];

  if (target?.id !== undefined) {
    await db.sync_queue.delete(target.id);
  }
}

async function removeQueuedOpsForEntityUuids(entity: string, uuids: string[]): Promise<void> {
  const unique = [...new Set(uuids.filter(Boolean))];
  if (!unique.length) return;

  const ids: number[] = [];
  for (const uuid of unique) {
    const items = await db.sync_queue.where("uuid").equals(uuid).toArray();
    for (const item of items) {
      if (item.entity === entity && item.id !== undefined) {
        ids.push(item.id);
      }
    }
  }

  if (ids.length) {
    await db.sync_queue.bulkDelete(ids);
  }
}

function matchesSearch(row: InstallmentRow, q: string): boolean {
  return [
    row.sale_id,
    row.uuid,
    row.sale_uuid,
    row.status,
    row.installment_no,
    row.amount,
    row.paid_amount,
    row.apartment_sale_id,
    row.customer_id,
    row.apartment_id,
  ].some((value) => String(value ?? "").toLowerCase().includes(q));
}

function parseInstallmentsPayload(payload: unknown): { list: Obj[]; hasMore: boolean; serverTime: string } {
  if (Array.isArray(payload)) {
    return { list: payload.map(asObj), hasMore: false, serverTime: new Date().toISOString() };
  }

  const root = asObj(payload);
  const meta = asObj(root.meta);
  const topData = root.data;

  if (Array.isArray(topData)) {
    return {
      list: topData.map(asObj),
      hasMore: Boolean(meta.has_more),
      serverTime: String(meta.server_time ?? new Date().toISOString()),
    };
  }

  const paged = asObj(topData);
  const nested = paged.data;
  if (Array.isArray(nested)) {
    const current = Number(paged.current_page ?? 1);
    const last = Number(paged.last_page ?? 1);
    return {
      list: nested.map(asObj),
      hasMore: current < last,
      serverTime: String(meta.server_time ?? new Date().toISOString()),
    };
  }

  return { list: [], hasMore: false, serverTime: new Date().toISOString() };
}

function toApiPayload(row: InstallmentRow): Obj {
  return {
    uuid: row.uuid,
    apartment_sale_id: row.apartment_sale_id > 0 ? row.apartment_sale_id : undefined,
    sale_uuid: String(row.sale_uuid ?? "").trim() || undefined,
    sale_id: String(row.sale_id ?? "").trim() || undefined,
    installment_no: row.installment_no,
    amount: row.amount,
    due_date: toIsoDate(row.due_date),
    paid_amount: row.paid_amount,
    paid_date: row.paid_date ? toIsoDate(row.paid_date) : null,
    status: normalizeStatus(row.status),
    updated_at: row.updated_at,
  };
}

async function removeLocalPreviewInstallmentsForSales(saleUuids: string[], saleIds: number[] = []): Promise<void> {
  const idsToDelete: string[] = [];
  const uniqueSaleUuids = [...new Set(saleUuids.map((value) => value.trim()).filter(Boolean))];
  const uniqueSaleIds = [...new Set(saleIds.filter((value) => value > 0))];

  for (const saleUuid of uniqueSaleUuids) {
    const rows = await db.installments.where("sale_uuid").equals(saleUuid).toArray();
    idsToDelete.push(...rows.filter((row) => row.local_only).map((row) => row.uuid));
  }

  for (const saleId of uniqueSaleIds) {
    const rows = await db.installments.where("apartment_sale_id").equals(saleId).toArray();
    idsToDelete.push(...rows.filter((row) => row.local_only).map((row) => row.uuid));
  }

  const uniqueIds = [...new Set(idsToDelete.filter(Boolean))];
  if (uniqueIds.length) {
    await db.installments.bulkDelete(uniqueIds);
  }
}

async function refreshSaleInstallmentsFromServer(apartmentSaleId: number): Promise<void> {
  if (apartmentSaleId <= 0) return;

  let page = 1;
  const allRows: InstallmentRow[] = [];

  while (true) {
    const res = await api.get("/api/installments", {
      params: { apartment_sale_id: apartmentSaleId, page, per_page: PULL_PAGE_SIZE },
    });
    const parsed = parseInstallmentsPayload(res.data);
    const rows = parsed.list.map(sanitizeInstallment).filter((row) => row.uuid);
    allRows.push(...rows);

    if (!parsed.hasMore) break;
    page += 1;
  }

  const existing = await db.installments.where("apartment_sale_id").equals(apartmentSaleId).toArray();
  const incomingUuids = new Set(allRows.map((row) => row.uuid));
  const staleUuids = existing.filter((row) => !incomingUuids.has(row.uuid)).map((row) => row.uuid);
  const incomingSaleUuids = [...new Set(allRows.map((row) => String(row.sale_uuid ?? "").trim()).filter(Boolean))];

  await removeLocalPreviewInstallmentsForSales(incomingSaleUuids, [apartmentSaleId]);
  if (staleUuids.length) {
    const staleWithoutFreshServerRows = staleUuids.filter((uuid) => {
      const row = existing.find((item) => item.uuid === uuid);
      return row?.local_only;
    });
    if (staleWithoutFreshServerRows.length) {
      await db.installments.bulkDelete(staleWithoutFreshServerRows);
    }
  }
  if (allRows.length) {
    await db.installments.bulkPut(allRows);
  }
}

async function recalculateFinancialForInstallment(row: InstallmentRow): Promise<void> {
  const directSaleUuid = String(row.sale_uuid ?? "").trim();
  if (directSaleUuid) {
    await apartmentSaleFinancialRecalculateForSaleUuid(directSaleUuid, { queue: false });
    return;
  }

  if (row.apartment_sale_id > 0) {
    const sale = await db.apartment_sales.where("id").equals(row.apartment_sale_id).first();
    if (sale?.uuid) {
      await apartmentSaleFinancialRecalculateForSaleUuid(sale.uuid, { queue: false });
    }
  }
}

async function resolveLocalSaleForInstallment(row: InstallmentRow): Promise<ApartmentSaleRow | undefined> {
  const saleUuid = String(row.sale_uuid ?? "").trim();
  if (saleUuid) {
    const sale = await db.apartment_sales.get(saleUuid);
    if (sale) return sale;
  }

  if (row.apartment_sale_id > 0) {
    return db.apartment_sales.where("id").equals(row.apartment_sale_id).first();
  }

  return undefined;
}

async function syncLocalSaleAfterInstallmentPayment(row: InstallmentRow): Promise<void> {
  const sale = await resolveLocalSaleForInstallment(row);
  if (!sale) return;

  await apartmentSaleFinancialRecalculateForSaleUuid(sale.uuid, { queue: false });

  const byUuid = sale.uuid ? await db.installments.where("sale_uuid").equals(sale.uuid).toArray() : [];
  const byId =
    sale.id && sale.id > 0 ? await db.installments.where("apartment_sale_id").equals(sale.id).toArray() : [];
  const merged = new Map<string, InstallmentRow>();
  for (const item of [...byUuid, ...byId]) {
    merged.set(item.uuid || `${item.apartment_sale_id}:${item.installment_no}`, item);
  }
  const rows = [...merged.values()].filter((item) => normalizeStatus(item.status) !== "cancelled");
  if (!rows.length) return;

  const allPaid = rows.every((item) => toAmount(item.paid_amount) + 0.0001 >= toAmount(item.amount));
  const paidTotal = rows.reduce((sum, item) => sum + toAmount(item.paid_amount), 0);
  const firstPaid = rows.some((item) => toAmount(item.paid_amount) > 0);

  const financial = await apartmentSaleFinancialRecalculateForSaleUuid(sale.uuid, { queue: false });
  const deedEligible =
    allPaid &&
    toAmount(financial?.customer_debt ?? 0) <= 0.0001 &&
    toAmount(financial?.remaining_municipality ?? 0) <= 0.0001;
  const status = String(sale.status ?? "").trim().toLowerCase();
  const nextStatus =
    allPaid && !["cancelled", "terminated", "defaulted"].includes(status) ? "completed" : sale.status;

  const updatedSale: ApartmentSaleRow = {
    ...sale,
    status: nextStatus,
    installments_count: rows.length,
    installments_paid_total: Number(paidTotal.toFixed(2)),
    has_paid_installments: paidTotal > 0,
    has_first_installment_paid: firstPaid,
    can_handover_key: firstPaid,
    deed_status: sale.deed_status === "issued" ? "issued" : deedEligible ? "eligible" : sale.deed_status,
    updated_at: Date.now(),
  };
  await db.apartment_sales.put(updatedSale);
  await db.installments.bulkPut(
    rows.map((item) => ({
      ...item,
      sale_status: updatedSale.status,
      updated_at: item.uuid === row.uuid ? row.updated_at : item.updated_at,
    }))
  );
}

function getLs(key: string): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(key);
}

function setLs(key: string, value: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, value);
}

function removeLs(key: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(key);
}

function getLsNumber(key: string): number | null {
  const raw = getLs(key);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export async function installmentsListLocal(query: InstallmentsLocalQuery = {}): Promise<InstallmentsLocalPage> {
  await installmentRetentionCleanupIfDue();

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? DEFAULT_PAGE_SIZE));
  const offset = (page - 1) * pageSize;
  const q = (query.q ?? "").trim().toLowerCase();
  const saleUuid = (query.saleUuid ?? "").trim();
  const saleId = (query.saleId ?? "").trim();
  const status = normalizeStatus(query.status);

  let rows = await db.installments.orderBy("updated_at").reverse().toArray();

  if (saleUuid) {
    rows = rows.filter((row) => row.sale_uuid === saleUuid);
  }
  if (saleId) {
    rows = rows.filter((row) => row.sale_id === saleId);
  }
  if ((query.status ?? "").trim()) {
    rows = rows.filter((row) => normalizeStatus(row.status) === status);
  }
  if (q) {
    rows = rows.filter((row) => matchesSearch(row, q));
  }

  const total = rows.length;
  const items = rows.slice(offset, offset + pageSize);
  return { items, page, pageSize, total, hasMore: offset + items.length < total };
}

export async function installmentsPaidTotalsBySaleUuidLocal(
  saleUuids: string[]
): Promise<Map<string, number>> {
  const unique = [...new Set(saleUuids.map((v) => v.trim()).filter(Boolean))];
  if (!unique.length) return new Map<string, number>();

  const sales = await db.apartment_sales.where("uuid").anyOf(unique).toArray();
  const saleIdToUuid = new Map<number, string>();
  for (const sale of sales) {
    if (typeof sale.id === "number" && sale.id > 0 && sale.uuid) {
      saleIdToUuid.set(sale.id, sale.uuid);
    }
  }

  const [byUuidRows, bySaleIdRows] = await Promise.all([
    db.installments.where("sale_uuid").anyOf(unique).toArray(),
    saleIdToUuid.size
      ? db.installments.where("apartment_sale_id").anyOf([...saleIdToUuid.keys()]).toArray()
      : Promise.resolve([] as InstallmentRow[]),
  ]);

  const rows = [...byUuidRows, ...bySaleIdRows];
  const totals = new Map<string, number>();
  const seenInstallments = new Set<string>();

  for (const row of rows) {
    if (row.uuid && seenInstallments.has(row.uuid)) continue;
    if (row.uuid) seenInstallments.add(row.uuid);

    const saleUuidFromRow = String(row.sale_uuid ?? "").trim();
    const saleUuid = saleUuidFromRow || saleIdToUuid.get(row.apartment_sale_id) || "";
    if (!saleUuid) continue;
    const paid = toAmount(row.paid_amount);
    const prev = totals.get(saleUuid) ?? 0;
    totals.set(saleUuid, Number((prev + paid).toFixed(2)));
  }

  return totals;
}

export async function installmentsPullToLocal(): Promise<{ pulled: number }> {
  if (!isOnline()) return { pulled: 0 };

  const cachedSince = getLs(CURSOR_KEY);
  const localCount = await db.installments.count();
  const since = localCount > 0 ? cachedSince : null;
  if (localCount === 0 && cachedSince) {
    removeLs(CURSOR_KEY);
  }
  let page = 1;
  let pulled = 0;
  let serverTime = new Date().toISOString();
  const touchedSaleIds = new Set<number>();
  const touchedSaleUuids = new Set<string>();

  while (true) {
    const params: Record<string, string | number> = { offline: 1, page, per_page: PULL_PAGE_SIZE };
    if (since && page === 1) params.since = since;

    const res = await api.get("/api/installments", { params });
    const parsed = parseInstallmentsPayload(res.data);

    const deletedUuids = parsed.list
      .filter((item) => isDeletedRecord(item))
      .map((item) => String(asObj(item).uuid ?? ""))
      .filter(Boolean);

    if (deletedUuids.length) {
      await db.installments.bulkDelete([...new Set(deletedUuids)]);
      await removeQueuedOpsForEntityUuids("installments", deletedUuids);
    }

    const rows = parsed.list
      .filter((item) => !isDeletedRecord(item))
      .map(sanitizeInstallment)
      .filter((row) => row.uuid);

    if (rows.length) {
      await removeLocalPreviewInstallmentsForSales(
        rows.map((row) => String(row.sale_uuid ?? "").trim()).filter(Boolean),
        rows.map((row) => row.apartment_sale_id).filter((id) => id > 0)
      );
      await db.installments.bulkPut(rows);
      pulled += rows.length;
      for (const row of rows) {
        if (row.apartment_sale_id > 0) {
          touchedSaleIds.add(row.apartment_sale_id);
        }
        const saleUuid = String(row.sale_uuid ?? "").trim();
        if (saleUuid) touchedSaleUuids.add(saleUuid);
      }
    }

    serverTime = parsed.serverTime;
    if (!parsed.hasMore) break;
    page += 1;
  }

  if (since) {
    for (const apartmentSaleId of touchedSaleIds) {
      await refreshSaleInstallmentsFromServer(apartmentSaleId);
    }
  }

  for (const apartmentSaleId of touchedSaleIds) {
    const sale = await db.apartment_sales.where("id").equals(apartmentSaleId).first();
    if (sale?.uuid) touchedSaleUuids.add(sale.uuid);
  }

  if (touchedSaleUuids.size) {
    await Promise.all(
      [...touchedSaleUuids].map((saleUuid) =>
        apartmentSaleFinancialRecalculateForSaleUuid(saleUuid, { queue: false })
      )
    );
  }

  setLs(CURSOR_KEY, serverTime);
  await installmentRetentionCleanupIfDue();
  return { pulled };
}

export async function installmentPay(uuid: string, input: InstallmentPayInput): Promise<InstallmentRow> {
  const existing = await db.installments.get(uuid);
  if (!existing) throw new Error("Installment not found locally.");
  const linkedSale = await resolveLocalSaleForInstallment(existing);
  if (existing.apartment_sale_id <= 0 && !linkedSale?.uuid) {
    throw new Error("Installment is not linked to a synced sale yet.");
  }
  if (normalizeStatus(existing.status) === "cancelled") {
    throw new Error("Cancelled installment cannot be paid.");
  }
  const saleStatus = normalizeSaleStatus(existing.sale_status || linkedSale?.status);
  if (saleStatus === "pending") {
    throw new Error("Admin approval is required before installment payment can continue.");
  }
  if (saleStatus === "cancelled" || saleStatus === "terminated" || saleStatus === "defaulted") {
    throw new Error("Cancelled/terminated/defaulted sales cannot receive installment payments.");
  }

  const requested = toAmount(input.amount);
  if (requested <= 0) throw new Error("Payment amount must be greater than 0.");
  const accountId = toPositiveInt(input.account_id);
  if (accountId <= 0) throw new Error("Payment account is required.");

  const remaining = Math.max(0, Number((existing.amount - existing.paid_amount).toFixed(2)));
  if (remaining <= 0) throw new Error("Installment is already fully paid.");

  const paid = Math.min(requested, remaining);
  const nextPaid = Number((existing.paid_amount + paid).toFixed(2));
  const paidDateTs = input.paid_date ? toTs(input.paid_date) : Date.now();
  const paymentUuid = crypto.randomUUID();
  const paymentMethod = String(input.payment_method ?? "cash").trim() || "cash";
  const referenceNo = String(input.reference_no ?? "").trim();
  const notes = String(input.notes ?? "").trim();

  const updated: InstallmentRow = {
    ...existing,
    paid_amount: nextPaid,
    remaining_amount: Math.max(0, Number((existing.amount - nextPaid).toFixed(2))),
    paid_date: paidDateTs,
    updated_at: Date.now(),
  };
  updated.status = deriveStatus(updated);
  const online = isOnline();
  const offlineAccount = online ? undefined : await assertLocalPaymentPreviewReady(accountId);

  await db.installments.put(updated);
  await recalculateFinancialForInstallment(updated);
  await syncLocalSaleAfterInstallmentPayment(updated);

  if (!online) {
    await createLocalPaymentPreview({
      installment: updated,
      accountId,
      amountUsd: paid,
      paidDateTs,
      paymentUuid,
      paymentMethod,
      referenceNo,
      notes,
    });
    await enqueueSync({
      entity: "installments",
      uuid,
      localKey: `${uuid}:payment:${paymentUuid}`,
      action: "update",
      payload: {
        ...toApiPayload(updated),
        payment_uuid: paymentUuid,
        payment_amount: paid,
        account_id: accountId,
        account_uuid: offlineAccount?.uuid ?? null,
        payment_method: paymentMethod,
        reference_no: referenceNo || null,
        notes: notes || null,
      },
      rollbackSnapshot: existing,
    });
    emitInstallmentsChanged({ saleUuid: updated.sale_uuid, installmentUuid: updated.uuid });
    notifySuccess("Installment payment saved offline. It will sync when online.");
    return updated;
  }

  try {
    const res = await api.post(`/api/installments/${uuid}/pay`, {
      amount: paid,
      paid_date: toIsoDate(paidDateTs),
      account_id: accountId,
      payment_method: paymentMethod,
      reference_no: referenceNo || undefined,
      notes: notes || undefined,
    });
    const parsed = sanitizeInstallment(asObj(res.data).data ?? updated);
    const saved = !parsed.uuid ? updated : parsed;
    await db.installments.put(saved);
    await Promise.all([
      recalculateFinancialForInstallment(saved),
      syncLocalSaleAfterInstallmentPayment(saved),
      accountsPullToLocal(),
      accountTransactionsPullToLocal(),
    ]);
    emitInstallmentsChanged({ saleUuid: saved.sale_uuid, installmentUuid: saved.uuid });
    notifySuccess("Installment payment saved successfully.");
    return saved;
  } catch (error: unknown) {
    if (isValidationError(getApiStatus(error))) {
      await db.installments.put(existing);
      await recalculateFinancialForInstallment(existing);
      await syncLocalSaleAfterInstallmentPayment(existing);
      emitInstallmentsChanged({ saleUuid: existing.sale_uuid, installmentUuid: existing.uuid });
      await removeLatestQueueItem(uuid, "update");
      const message = getApiErrorMessage(error);
      notifyError(message);
      throw new Error(message);
    }

    const account = await getAccountById(accountId);
    try {
      await createLocalPaymentPreview({
        installment: updated,
        accountId,
        amountUsd: paid,
        paidDateTs,
        paymentUuid,
        paymentMethod,
        referenceNo,
        notes,
      });
    } catch (previewError: unknown) {
      notifyInfo(
        previewError instanceof Error
          ? previewError.message
          : "Payment was queued, but the local account preview could not be updated."
      );
    }
    await enqueueSync({
      entity: "installments",
      uuid,
      localKey: `${uuid}:payment:${paymentUuid}`,
      action: "update",
      payload: {
        ...toApiPayload(updated),
        payment_uuid: paymentUuid,
        payment_amount: paid,
        account_id: accountId,
        account_uuid: account?.uuid ?? null,
        payment_method: paymentMethod,
        reference_no: referenceNo || null,
        notes: notes || null,
      },
      rollbackSnapshot: existing,
    });
    emitInstallmentsChanged({ saleUuid: updated.sale_uuid, installmentUuid: updated.uuid });
    notifyInfo("Installment payment saved locally. Server sync will retry later.");
    return updated;
  }
}

async function installmentRetentionCleanup(): Promise<number> {
  const retentionDays = getOfflineModuleRetentionDays("installments", RETENTION_DAYS);
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const pending = await db.sync_queue.where("entity").equals("installments").toArray();
  const locked = new Set(pending.map((item) => item.uuid));

  const oldRows = await db.installments.where("updated_at").below(cutoff).toArray();
  const removable = oldRows.filter((row) => !locked.has(row.uuid)).map((row) => row.uuid);
  if (removable.length) {
    await db.installments.bulkDelete(removable);
  }

  return removable.length;
}

export async function installmentRetentionCleanupIfDue(): Promise<number> {
  const now = Date.now();
  const last = getLsNumber(CLEANUP_KEY);
  if (last !== null && now - last < CLEANUP_INTERVAL_MS) return 0;

  const removed = await installmentRetentionCleanup();
  setLs(CLEANUP_KEY, String(now));
  return removed;
}
