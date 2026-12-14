"use client";

import { useState, type FormEvent } from "react";
import { FormField } from "@/components/ui/FormField";
import { useLanguage } from "../../../app/context/LanguageContext";
import type { AccountingLabel } from "@/i18n/messages/accounting";
import type { AccountingRow, AccountingWorkspace } from "@/modules/accounting/accounting.repo";
import { cacheAccountingEvidence } from "@/modules/accounting/accounting.repo";
import { DocumentFileDropzone } from "@/components/documents/DocumentFileDropzone";

export type AccountingFormKind = "accounts" | "journals" | "periods" | "orders" | "invoices" | "budgets" | "reconciliations" | "payment" | "operations" | "statement-lines";
type Field = { key: string; label: AccountingLabel; type?: "text" | "number" | "textarea" | "date" | "select"; options?: { value: string | number; label: string }[]; required?: boolean };
export const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
export const costCategories: AccountingLabel[] = ["land", "design", "construction", "cement", "steel", "materials", "labor", "subcontractors", "equipment", "marketing", "utilities", "municipality", "other"];

export function AccountingForm({ kind, workspace, record, onSave, busy, fixedPurchaseRequestId, fixedPurchaseOrderId, purchaseRequestItems }: {
  kind: AccountingFormKind; workspace: AccountingWorkspace; record?: AccountingRow; onSave: (payload: Record<string, unknown>) => Promise<void>; busy: boolean;
  fixedPurchaseRequestId?: number;
  fixedPurchaseOrderId?: number;
  purchaseRequestItems?: { id: number; name: string; unit?: string | null; quantity: number; unitPrice?: number | null }[];
}) {
  const { t, tr } = useLanguage();
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  const quoteItems = kind === "orders" && fixedPurchaseRequestId ? purchaseRequestItems ?? [] : null;
  const [prices, setPrices] = useState<Record<number, string>>(() => Object.fromEntries(
    (quoteItems ?? []).map(item => [item.id, item.unitPrice && item.unitPrice > 0 ? String(item.unitPrice) : ""])
  ));
  const quoteTotal = quoteItems?.reduce((sum, item) =>
    sum + Math.round(item.quantity * Number(prices[item.id] || 0) * 100), 0) ?? 0;
  const label = (key: AccountingLabel) => t(`accounting.${key}`, key);
  const [values, setValues] = useState<Record<string, string | number>>(() => {
    const firstLine = Array.isArray(record?.lines) ? record.lines[0] as Record<string, unknown> : {};
    const dimensions = kind === "journals" ? Object.fromEntries(["project_id", "township_id", "phase", "building", "cost_category"].map(key => [key, firstLine?.[key] ?? ""])) : {};
    return { uuid: crypto.randomUUID(), entry_date: today(), order_date: today(), invoice_date: today(), payment_date: today(), statement_date: today(), debit: "0", credit: "0", amount_usd: "0.00", outstanding_deposits: "0.00", outstanding_payments: "0.00", type: "asset", ...dimensions, ...Object.fromEntries(Object.entries(record || {}).filter(([, value]) => typeof value === "string" || typeof value === "number")) } as Record<string, string | number>;
  });
  const [lines, setLines] = useState(() => Array.isArray(record?.lines) ? (record.lines as Record<string, unknown>[]).map(line => ({ ledger_account_id: String(line.ledger_account_id || ""), debit: String(line.debit || "0.00"), credit: String(line.credit || "0.00") })) : [{ ledger_account_id: "", debit: "0.00", credit: "0.00" }, { ledger_account_id: "", debit: "0.00", credit: "0.00" }]);
  const options = (rows: AccountingRow[] = [], key = "name") => rows.map(row => ({ value: Number(row.id), label: String(row[key] || row.id) }));
  const projects = options(workspace.projects);
  const townships = options(workspace.townships.filter(row => String(row.project_id) === String(values.project_id)));
  const projectFields: Field[] = [{ key: "project_id", label: "project", type: "select", options: projects, required: kind === "budgets" }, { key: "township_id", label: "township", type: "select", options: [{ value: "", label: "-" }, ...townships] }, { key: "phase", label: "phase" }, { key: "building", label: "building" }, { key: "cost_category", label: "category", type: "select", options: costCategories.map(key => ({ value: key, label: label(key) })), required: kind === "budgets" }];
  const reference: Field = { key: "document_reference", label: "reference", required: true };
  projectFields.push({ key: "block_name", label: "block" });
  const fields: Record<AccountingFormKind, Field[]> = {
    operations: [], "statement-lines": [],
    accounts: [{ key: "code", label: "code", required: true }, { key: "name", label: "name", required: true }, { key: "type", label: "type", type: "select", options: ["asset", "liability", "equity", "revenue", "expense"].map(key => ({ value: key, label: label(key === "revenue" ? "revenueType" : key as AccountingLabel) })) }, { key: "parent_id", label: "parent", type: "select", options: [{ value: "", label: "-" }, ...options(workspace.ledger_accounts?.filter(row => row.type === values.type && !row.payment_account_id))] }],
    journals: [{ key: "entry_date", label: "date", type: "date", required: true }, { key: "source_reference", label: "reference", required: true }, { key: "description", label: "description", type: "textarea", required: true }, ...projectFields],
    periods: [{ key: "name", label: "name", required: true }, { key: "start_date", label: "start", type: "date", required: true }, { key: "end_date", label: "end", type: "date", required: true }],
    orders: [...(fixedPurchaseRequestId ? [] : [{ key: "purchase_request_id", label: "purchaseRequest" as AccountingLabel, type: "select" as const, options: options(workspace.purchase_requests.filter(row => row.status === "approved" && !row.payment_account_transaction_id && !workspace.orders.some(order => order.purchase_request_id === row.id)), "request_no"), required: true }]), { key: "order_date", label: "date", type: "date", required: true }, reference, { key: "notes", label: "notes", type: "textarea" }],
    invoices: [...(fixedPurchaseOrderId ? [] : [{ key: "purchase_order_id", label: "order" as AccountingLabel, type: "select" as const, options: options(workspace.orders.filter(row => row.status === "approved"), "number"), required: true }]), { key: "invoice_number", label: "invoiceNumber", required: true }, { key: "invoice_date", label: "invoiceDate", type: "date", required: true }, { key: "due_date", label: "dueDate", type: "date", required: true }, { key: "amount_usd", label: "amount", type: "number", required: true }, reference],
    budgets: [...projectFields, { key: "amount_usd", label: "budget", type: "number", required: true }, { key: "area_sqm", label: "area", type: "number" }, { key: "notes", label: "notes", type: "textarea" }],
    reconciliations: [{ key: "account_id", label: "paymentAccount", type: "select", options: options(workspace.accounts), required: true }, { key: "statement_date", label: "statementDate", type: "date", required: true }, { key: "statement_balance", label: "statementBalance", type: "number", required: true }, { key: "outstanding_deposits", label: "deposits", type: "number", required: true }, { key: "outstanding_payments", label: "payments", type: "number", required: true }, reference],
    payment: [{ key: "account_id", label: "paymentAccount", type: "select", options: workspace.accounts?.map(row => ({ value: Number(row.id), label: `${row.name} (${row.currency}) - ${row.current_balance}` })), required: true }, { key: "payment_date", label: "paymentDate", type: "date", required: true }, { key: "amount_usd", label: "amount", type: "number", required: true }, reference],
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    setFileError("");
    const payload: Record<string, unknown> = { uuid: values.uuid };
    if (quoteItems) {
      const items = quoteItems.map(item => ({ id: item.id, unit_price: Number(prices[item.id]) }));
      if (!items.length || items.some(item => !Number.isSafeInteger(item.id) || item.id < 1 || !Number.isFinite(item.unit_price) || item.unit_price <= 0)) {
        setFileError(t("financeSimple.orderPriceRequired"));
        return;
      }
      payload.items = items;
    }
    if (["journals", "orders", "invoices", "payment"].includes(kind)) {
      if (!files[0] && !record?.evidence_uuid) { setFileError(label("evidenceRequired")); return; }
      try { payload.evidence_uuid = files[0] ? await cacheAccountingEvidence(files[0]) : record?.evidence_uuid; }
      catch (error) { setFileError(error instanceof Error ? error.message : label("error")); return; }
    }
    for (const field of fields[kind]) payload[field.key] = values[field.key] === "" || values[field.key] === undefined ? null : values[field.key];
    if (kind === "orders" && fixedPurchaseRequestId) payload.purchase_request_id = fixedPurchaseRequestId;
    if (kind === "invoices" && fixedPurchaseOrderId) payload.purchase_order_id = fixedPurchaseOrderId;
    if (kind === "journals") {
      payload.lines = lines.map(line => ({ ...line, project_id: payload.project_id, township_id: payload.township_id, phase: payload.phase || "", building: payload.building || "", cost_category: payload.cost_category }));
      for (const field of projectFields) delete payload[field.key];
    }
    await onSave(payload);
  }
  const ledgerOptions = workspace.ledger_accounts?.filter(row => !row.payment_account_id && !["1100", "1110"].includes(String(row.code)) && !workspace.ledger_accounts?.some(child => child.parent_id === row.id)).map(row => ({ value: Number(row.id), label: `${row.code} - ${tr(String(row.name))}` }));
  const totalDebit = lines.reduce((sum, line) => sum + Math.round(Number(line.debit) * 100), 0);
  const totalCredit = lines.reduce((sum, line) => sum + Math.round(Number(line.credit) * 100), 0);
  return <form onSubmit={submit} className="space-y-5">
    {quoteItems && <fieldset className="min-w-0 space-y-3 rounded-xl border border-slate-300 p-4 dark:border-slate-700">
      <legend className="px-1 font-semibold">{t("financeSimple.orderUnitPrices")}</legend>
      <p className="text-sm text-slate-500 dark:text-slate-400">{t("financeSimple.orderQuoteHelp")}</p>
      {quoteItems.map(item => <div key={item.id} className="grid min-w-0 items-center gap-2 sm:grid-cols-2">
        <div className="break-words"><strong>{item.name}</strong>
          <p className="text-sm">{t("financeSimple.orderQuantity")}: {item.quantity} {item.unit}</p>
        </div>
        <label className="text-sm">{t("financeSimple.orderUnitPrice")}
          <input className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-700"
            aria-label={`${item.name}: ${t("financeSimple.orderUnitPrice")}`} type="number" inputMode="decimal"
            value={prices[item.id] ?? ""} min="0.01" step="0.01" required disabled={busy}
            onChange={event => setPrices({ ...prices, [item.id]: event.target.value })} />
        </label>
      </div>)}
      <p className="text-end font-semibold">{t("financeSimple.orderTotal")}: <output dir="ltr">${(quoteTotal / 100).toFixed(2)}</output></p>
    </fieldset>}
    <p className="text-sm text-slate-500 dark:text-slate-400">{label(kind === "reconciliations" ? "nativeCurrency" : kind === "periods" ? "periodHelp" : kind === "budgets" ? "scopeHelp" : "documentHelp")}</p>
    <div className="grid gap-4 sm:grid-cols-2">{fields[kind].map(field => <div key={field.key} className={field.type === "textarea" ? "sm:col-span-2" : ""}>
      <FormField label={label(field.label)} type={field.type} value={values[field.key] ?? ""} required={field.required} options={field.options} onChange={value => setValues(old => ({ ...old, [field.key]: value, ...(field.key === "project_id" ? { township_id: "" } : {}) }))} />
    </div>)}</div>
    {kind === "journals" && <div className="space-y-3">{lines.map((line, index) => <div key={index} className="grid gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-[2fr_1fr_1fr_auto]">
      <FormField label={label("account")} type="select" options={ledgerOptions} value={line.ledger_account_id} onChange={value => setLines(old => old.map((item, i) => i === index ? { ...item, ledger_account_id: String(value) } : item))} />
      {(["debit", "credit"] as const).map(key => <FormField key={key} label={label(key)} type="number" value={line[key]} onChange={value => setLines(old => old.map((item, i) => i === index ? { ...item, [key]: String(value) } : item))} />)}
      <button type="button" disabled={lines.length <= 2} onClick={() => setLines(old => old.filter((_, i) => i !== index))} className="text-red-600 disabled:opacity-30">{label("remove")}</button>
    </div>)}<button type="button" onClick={() => setLines(old => [...old, { ledger_account_id: "", debit: "0.00", credit: "0.00" }])} className="text-blue-600">{label("addLine")}</button>
    <p className={totalDebit === totalCredit ? "text-emerald-600" : "text-red-600"}>{label("debit")}: {(totalDebit / 100).toFixed(2)} / {label("credit")}: {(totalCredit / 100).toFixed(2)}</p>
    <p className="text-sm text-slate-500">{label("makerChecker")}</p></div>}
    {["journals", "orders", "invoices", "payment"].includes(kind) && <DocumentFileDropzone files={files} onFilesChange={setFiles} onRemoveFile={() => setFiles([])} onClearFiles={() => setFiles([])} multiple={false} disabled={busy} title={label("evidence")} subtitle={label("evidenceHelp")} showSummary={false} />}
    {fileError && <p role="alert" className="text-sm text-red-600">{fileError}</p>}
    <button type="submit" disabled={busy} className="rounded-xl bg-blue-600 px-5 py-2.5 font-medium text-white disabled:opacity-40">{label(kind === "payment" ? "payment" : "save")}</button>
  </form>;
}
