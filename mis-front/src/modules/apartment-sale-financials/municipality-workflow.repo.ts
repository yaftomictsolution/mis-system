import { db, type ApartmentSaleFinancialRow } from "@/db/localDB";
import { api } from "@/lib/api";
import { enqueueSync } from "@/sync/queue";
import {
  apartmentSaleFinancialGetLocal,
  apartmentSaleFinancialUpdateLocal,
} from "@/modules/apartment-sale-financials/apartment-sale-financials.repo";
import { apartmentSaleGetLocal } from "@/modules/apartment-sales/apartment-sales.repo";

type Obj = Record<string, unknown>;
const RECEIPT_CACHE_PREFIX = "municipality_receipts:";
const isOnline = () => typeof navigator !== "undefined" && navigator.onLine;
const nowIso = () => new Date().toISOString();

export type MunicipalityLetter = {
  uuid: string;
  letter_no: string;
  issued_at: string | null;
  apartment_sale_id: number;
  sale_uuid: string;
  municipality_share_amount: number;
  remaining_municipality: number;
  printable_html: string;
};

export type MunicipalityReceipt = {
  id?: number;
  uuid: string;
  apartment_sale_id: number;
  receipt_no: string;
  payment_date: string;
  amount: number;
  payment_method: string;
  payment_source?: "customer_direct" | "legacy";
  account_id?: number | null;
  notes?: string | null;
  received_by?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type MunicipalityReceiptInput = {
  uuid?: string;
  amount: number;
  payment_date?: string;
  payment_method?: "cash" | "bank" | "transfer" | "cheque";
  receipt_no: string;
  notes?: string;
};

const asObj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});

const toMoney = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(2));
};

function getApiErrorMessage(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown; errors?: unknown } } }).response?.data;
  if (typeof data?.message === "string" && data.message.trim()) return data.message;

  if (data?.errors && typeof data.errors === "object") {
    for (const key of Object.keys(data.errors)) {
      const value = (data.errors as Obj)[key];
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    }
  }

  return "Request failed.";
}

function getApiStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } }).response?.status;
}

function receiptCacheKey(saleUuid: string): string {
  return `${RECEIPT_CACHE_PREFIX}${saleUuid}`;
}

function sanitizeLetter(input: unknown): MunicipalityLetter {
  const row = asObj(input);
  return {
    uuid: String(row.uuid ?? ""),
    letter_no: String(row.letter_no ?? ""),
    issued_at: row.issued_at ? String(row.issued_at) : null,
    apartment_sale_id: Math.max(0, Number(row.apartment_sale_id) || 0),
    sale_uuid: String(row.sale_uuid ?? ""),
    municipality_share_amount: toMoney(row.municipality_share_amount),
    remaining_municipality: toMoney(row.remaining_municipality),
    printable_html: String(row.printable_html ?? ""),
  };
}

function sanitizeReceipt(input: unknown): MunicipalityReceipt {
  const row = asObj(input);
  const id = Number(row.id);
  return {
    id: Number.isFinite(id) && id > 0 ? Math.trunc(id) : undefined,
    uuid: String(row.uuid ?? ""),
    apartment_sale_id: Math.max(0, Number(row.apartment_sale_id) || 0),
    receipt_no: String(row.receipt_no ?? ""),
    payment_date: String(row.payment_date ?? ""),
    amount: toMoney(row.amount),
    payment_method: String(row.payment_method ?? "cash"),
    payment_source: row.payment_source === "customer_direct" ? "customer_direct" : "legacy",
    account_id: row.account_id == null ? null : Number(row.account_id),
    notes: row.notes ? String(row.notes) : null,
    received_by: row.received_by ? Number(row.received_by) : null,
    created_at: row.created_at ? String(row.created_at) : null,
    updated_at: row.updated_at ? String(row.updated_at) : null,
  };
}

function sanitizeFinancial(input: unknown): ApartmentSaleFinancialRow | null {
  const row = asObj(input);
  const saleUuid = String(row.uuid ?? row.sale_uuid ?? "");
  if (!saleUuid) return null;

  return {
    id: Number.isFinite(Number(row.id)) ? Math.max(0, Math.trunc(Number(row.id))) : undefined,
    uuid: saleUuid,
    sale_uuid: String(row.sale_uuid ?? saleUuid),
    apartment_sale_id: Number.isFinite(Number(row.apartment_sale_id))
      ? Math.max(0, Math.trunc(Number(row.apartment_sale_id)))
      : undefined,
    accounts_status: String(row.accounts_status ?? "open"),
    municipality_share_15: toMoney(row.municipality_share_15),
    delivered_to_municipality: toMoney(row.delivered_to_municipality),
    remaining_municipality: toMoney(row.remaining_municipality),
    company_share_85: toMoney(row.company_share_85),
    delivered_to_company: toMoney(row.delivered_to_company),
    rahnama_fee_1: toMoney(row.rahnama_fee_1),
    customer_debt: toMoney(row.customer_debt),
    discount_or_contractor_deduction: toMoney(row.discount_or_contractor_deduction),
    updated_at: Number.isFinite(Number(row.updated_at)) ? Math.max(0, Math.trunc(Number(row.updated_at))) : Date.now(),
  };
}

async function getCachedReceipts(saleUuid: string): Promise<MunicipalityReceipt[]> {
  const row = await db.api_cache.get(receiptCacheKey(saleUuid));
  const list = Array.isArray(row?.data) ? row.data : [];
  return list.map(sanitizeReceipt).filter((receipt) => receipt.uuid);
}

async function putCachedReceipts(saleUuid: string, receipts: MunicipalityReceipt[]): Promise<void> {
  await db.api_cache.put({
    key: receiptCacheKey(saleUuid),
    data: receipts,
    updated_at: Date.now(),
    ttl_seconds: 365 * 24 * 60 * 60,
  });
}

function mergeReceipts(remote: MunicipalityReceipt[], local: MunicipalityReceipt[]): MunicipalityReceipt[] {
  const byUuid = new Map<string, MunicipalityReceipt>();
  for (const receipt of [...local, ...remote]) {
    if (!receipt.uuid) continue;
    byUuid.set(receipt.uuid, { ...byUuid.get(receipt.uuid), ...receipt });
  }

  return [...byUuid.values()].sort((a, b) => {
    const aTs = Date.parse(a.payment_date || a.created_at || "");
    const bTs = Date.parse(b.payment_date || b.created_at || "");
    return (Number.isFinite(bTs) ? bTs : 0) - (Number.isFinite(aTs) ? aTs : 0);
  });
}

async function buildLocalLetter(saleUuid: string): Promise<MunicipalityLetter> {
  const [sale, financial] = await Promise.all([
    apartmentSaleGetLocal(saleUuid),
    apartmentSaleFinancialGetLocal(saleUuid),
  ]);
  const saleLabel = sale?.sale_id || sale?.uuid || saleUuid;
  const municipalityShare = toMoney(financial?.municipality_share_15 ?? 0);
  const remaining = toMoney(financial?.remaining_municipality ?? municipalityShare);
  const delivered = toMoney(financial?.delivered_to_municipality ?? 0);
  const letterNo = `MUN-${String(saleLabel).slice(0, 40)}`;
  const printableHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Municipality Payment Letter</title></head><body><h1>Municipality Share Payment Letter</h1><p>Letter No: ${letterNo}</p><table border="1" cellspacing="0" cellpadding="8"><tbody><tr><th>Sale</th><td>${saleLabel}</td></tr><tr><th>Municipality Share (15%)</th><td>$${municipalityShare.toFixed(2)}</td></tr><tr><th>Delivered</th><td>$${delivered.toFixed(2)}</td></tr><tr><th>Remaining</th><td>$${remaining.toFixed(2)}</td></tr></tbody></table></body></html>`;

  return {
    uuid: `local-${saleUuid}`,
    letter_no: letterNo,
    issued_at: nowIso(),
    apartment_sale_id: sale?.id ?? 0,
    sale_uuid: saleUuid,
    municipality_share_amount: municipalityShare,
    remaining_municipality: remaining,
    printable_html: printableHtml,
  };
}

async function municipalityReceiptCreateLocal(
  saleUuid: string,
  input: MunicipalityReceiptInput
): Promise<{ receipt: MunicipalityReceipt; financial: ApartmentSaleFinancialRow | null; letter: MunicipalityLetter | null; apartmentStatus: string | null }> {
  // Commit the receipt, local balance and outbox together, or none of them.
  return db.transaction("rw", [db.api_cache, db.apartment_sale_financials, db.apartment_sales, db.installments, db.sync_queue], async () => {
  const normalizedSaleUuid = saleUuid.trim();
  const sale = await apartmentSaleGetLocal(normalizedSaleUuid);
  if (!sale) throw new Error("Apartment sale not found locally.");

  const saleStatus = String(sale.status ?? "").trim().toLowerCase();
  if (saleStatus === "pending") {
    throw new Error("Admin approval is required before municipality workflow can continue.");
  }
  if (saleStatus === "cancelled" || saleStatus === "terminated" || saleStatus === "defaulted") {
    throw new Error("Cancelled/terminated/defaulted sales cannot continue financial workflow.");
  }

  const currentFinancial =
    (await apartmentSaleFinancialGetLocal(normalizedSaleUuid)) ??
    (await apartmentSaleFinancialUpdateLocal(normalizedSaleUuid, {}, { queue: false }));
  const receiptUuid = input.uuid || crypto.randomUUID();
  if (!input.receipt_no.trim() || input.receipt_no.trim().length > 50) throw new Error("Enter the official municipality receipt number (maximum 50 characters).");
  const cached = await getCachedReceipts(normalizedSaleUuid);
  const existing = cached.find((row) => row.uuid === receiptUuid);
  if (existing) return { receipt: existing, financial: currentFinancial, letter: await buildLocalLetter(normalizedSaleUuid), apartmentStatus: null };
  if (cached.some((row) => row.receipt_no === input.receipt_no.trim())) throw new Error("This municipality receipt number is already recorded for this sale.");
  const remaining = toMoney(currentFinancial.remaining_municipality);
  const amount = toMoney(input.amount);
  if (amount <= 0) throw new Error("Amount must be greater than 0.");
  if (remaining <= 0) throw new Error("Municipality share is already settled for this sale.");
  if (amount > remaining) throw new Error("Amount cannot exceed remaining municipality share.");

  const receipt = sanitizeReceipt({
    uuid: receiptUuid,
    apartment_sale_id: sale.id ?? 0,
    receipt_no: input.receipt_no.trim(),
    payment_date: input.payment_date || new Date().toISOString().slice(0, 10),
    amount,
    payment_method: input.payment_method || "cash",
    account_id: null,
    payment_source: "customer_direct",
    notes: input.notes ?? null,
    created_at: nowIso(),
    updated_at: nowIso(),
  });

  await putCachedReceipts(normalizedSaleUuid, mergeReceipts([receipt], cached));

  const financial = await apartmentSaleFinancialUpdateLocal(
    normalizedSaleUuid,
    {
      delivered_to_municipality: toMoney(currentFinancial.delivered_to_municipality) + amount,
    },
    { queue: false }
  );
  const letter = await buildLocalLetter(normalizedSaleUuid);

  await enqueueSync({
    entity: "municipality_receipts",
    uuid: receipt.uuid,
    localKey: receipt.uuid,
    action: "create",
    payload: {
      uuid: receipt.uuid,
      sale_uuid: normalizedSaleUuid,
      apartment_sale_id: sale.id && sale.id > 0 ? sale.id : undefined,
      amount: receipt.amount,
      payment_date: receipt.payment_date,
      payment_method: receipt.payment_method,
      receipt_no: receipt.receipt_no,
      notes: receipt.notes,
    },
  });

  return {
    receipt,
    financial,
    letter,
    apartmentStatus: null,
  };
  });
}

export async function municipalityLetterGet(saleUuid: string): Promise<MunicipalityLetter> {
  if (!isOnline()) {
    return buildLocalLetter(saleUuid);
  }

  try {
    const res = await api.get(`/api/apartment-sales/${saleUuid}/municipality-letter`);
    return sanitizeLetter(asObj(res.data).data);
  } catch (error) {
    if (getApiStatus(error) === undefined) {
      return buildLocalLetter(saleUuid);
    }
    throw new Error(getApiErrorMessage(error));
  }
}

export async function municipalityLetterGenerate(saleUuid: string): Promise<MunicipalityLetter> {
  if (!isOnline()) {
    return buildLocalLetter(saleUuid);
  }

  try {
    const res = await api.post(`/api/apartment-sales/${saleUuid}/municipality-letter`);
    return sanitizeLetter(asObj(res.data).data);
  } catch (error) {
    if (getApiStatus(error) === undefined) {
      return buildLocalLetter(saleUuid);
    }
    throw new Error(getApiErrorMessage(error));
  }
}

export async function municipalityReceiptList(
  saleUuid: string,
  params: { page?: number; perPage?: number } = {}
): Promise<MunicipalityReceipt[]> {
  const page = Math.max(1, params.page ?? 1);
  const perPage = Math.min(100, Math.max(1, params.perPage ?? 100));
  const cached = await getCachedReceipts(saleUuid);

  if (!isOnline()) {
    return cached;
  }

  try {
    const res = await api.get(`/api/apartment-sales/${saleUuid}/municipality-receipts`, {
      params: { page, per_page: perPage },
    });

    const data = asObj(res.data);
    const rows = Array.isArray(data.data) ? data.data : [];
    const remote = rows.map(sanitizeReceipt);
    // A receipt may have been created while this GET was in flight. Never
    // replace that newer cache with the snapshot captured before the request.
    return await db.transaction("rw", db.api_cache, async () => {
      const merged = mergeReceipts(remote, await getCachedReceipts(saleUuid));
      await putCachedReceipts(saleUuid, merged);
      return merged;
    });
  } catch (error) {
    if (getApiStatus(error) === undefined) {
      return getCachedReceipts(saleUuid);
    }
    throw new Error(getApiErrorMessage(error));
  }
}

export async function municipalityReceiptCreate(
  saleUuid: string,
  input: MunicipalityReceiptInput
): Promise<{ receipt: MunicipalityReceipt; financial: ApartmentSaleFinancialRow | null; letter: MunicipalityLetter | null; apartmentStatus: string | null }> {
  // Preserve this ID if the server accepted the POST but its response was lost.
  input = { ...input, uuid: input.uuid || crypto.randomUUID() };
  if (!input.receipt_no.trim()) throw new Error("Enter the official municipality receipt number.");
  if (!isOnline()) {
    return municipalityReceiptCreateLocal(saleUuid, input);
  }

  try {
    const res = await api.post(`/api/apartment-sales/${saleUuid}/municipality-receipts`, input);
    const root = asObj(res.data);
    const payload = asObj(root.data);
    const source = Object.keys(payload).length ? payload : root;
    const receiptPayload = asObj(source.receipt);
    const financialPayload = asObj(source.financial);
    const financial = sanitizeFinancial(financialPayload);
    const normalizedFinancial = financial
      ? {
          ...financial,
          sale_uuid: financial.sale_uuid || saleUuid,
          uuid: financial.uuid || financial.sale_uuid || saleUuid,
        }
      : null;

    if (normalizedFinancial?.sale_uuid) {
      await db.apartment_sale_financials.put(normalizedFinancial);
    }
    const receipt = sanitizeReceipt(Object.keys(receiptPayload).length ? receiptPayload : source);
    await putCachedReceipts(saleUuid, mergeReceipts([receipt], await getCachedReceipts(saleUuid)));

    return {
      receipt,
      financial: normalizedFinancial,
      letter: source.letter ? sanitizeLetter(source.letter) : null,
      apartmentStatus: source.apartment_status ? String(source.apartment_status) : null,
    };
  } catch (error) {
    if (getApiStatus(error) === undefined) {
      return municipalityReceiptCreateLocal(saleUuid, input);
    }
    throw new Error(getApiErrorMessage(error));
  }
}


