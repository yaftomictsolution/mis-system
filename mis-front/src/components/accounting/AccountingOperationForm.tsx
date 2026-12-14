"use client";

import { useState, type FormEvent } from "react";
import { useLanguage } from "../../../app/context/LanguageContext";
import { FormField } from "@/components/ui/FormField";
import { DocumentFileDropzone } from "@/components/documents/DocumentFileDropzone";
import { cacheAccountingEvidence, type AccountingRow, type AccountingWorkspace } from "@/modules/accounting/accounting.repo";
import { costCategories, today } from "./AccountingForm";

const kinds = ["project_cost", "project_cost_payment", "opening_inventory", "apartment_cost", "resale_terms", "sale_cancellation", "customer_refund", "resale_seller_payment", "seller_recovery", "contractor_advance", "contractor_bill", "contractor_payment", "retention_release", "adjustment", "fiscal_close"];

export function AccountingOperationForm({ workspace, record, statement = false, busy, onSave, lockedFields = [], lockedKind = false }: {
  workspace: AccountingWorkspace; record?: AccountingRow; statement?: boolean; busy: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
  lockedFields?: string[]; lockedKind?: boolean;
}) {
  const { t, tr } = useLanguage();
  const label = (key: string) => t(`accounting.${key}`, key);
  const initial = (record?.payload || {}) as Record<string, unknown>;
  const [kind, setKind] = useState(String(record?.kind || "project_cost"));
  const [values, setValues] = useState<Record<string, string | number>>(() => ({ uuid: String(record?.uuid || crypto.randomUUID()), entry_date: String(record?.entry_date || today()), reference: String(record?.reference || ""), description: String(record?.description || ""), ...Object.fromEntries(Object.entries(initial).map(([key, value]) => [key, String(value)])) }));
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [statementText, setStatementText] = useState("");
  const [lines, setLines] = useState<Array<{ ledger_account_id: string; debit: string; credit: string }>>(() => Array.isArray(initial.lines) ? initial.lines as Array<{ ledger_account_id: string; debit: string; credit: string }> : [{ ledger_account_id: "", debit: "0.00", credit: "0.00" }, { ledger_account_id: "", debit: "0.00", credit: "0.00" }]);
  const option = (rows: AccountingRow[] = [], key = "name") => rows.map(row => ({ value: Number(row.id), label: tr(String(row[key] || row.id)) }));
  const set = (key: string, value: string | number) => setValues(old => ({ ...old, [key]: value }));
  const select = (key: string, text: string, rows: AccountingRow[] | undefined, name = "name", required = true) => <FormField key={key} type="select" label={label(text)} value={values[key] ?? ""} required={required} disabled={lockedFields.includes(key)} options={option(rows, name)} onChange={value => set(key, value)} />;
  const saleKind = ["resale_terms", "sale_cancellation", "customer_refund", "resale_seller_payment", "seller_recovery"].includes(kind);
  const cashKind = ["customer_refund", "resale_seller_payment", "seller_recovery", "contractor_payment", "contractor_advance", "project_cost_payment"].includes(kind);
  const projectKind = ["project_cost", "apartment_cost"].includes(kind);
  const contractorKind = ["contractor_bill", "contractor_payment", "contractor_advance", "retention_release"].includes(kind);
  const amountKind = !["sale_cancellation", "expense_payment", "adjustment", "fiscal_close"].includes(kind);
  const closingPeriods = workspace.periods?.filter(row => row.status === "open" && String(row.end_date) <= today()) || [];
  const selectedClosingPeriod = closingPeriods.find(row => String(row.id) === String(values.period_id));
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    try {
      if (!statement && kind === "fiscal_close" && !selectedClosingPeriod) throw new Error(label("chooseClosingPeriod"));
      if (!files[0] && !record?.evidence_uuid) throw new Error(label("evidenceRequired"));
      const evidence = files[0] ? await cacheAccountingEvidence(files[0]) : record?.evidence_uuid;
      if (statement) {
        const rows = statementText.trim().split(/\r?\n/).filter(Boolean).map(text => {
          const [transaction_date, reference, direction, amount] = text.split(",").map(value => value.trim());
          if (!/^\d{4}-\d{2}-\d{2}$/.test(transaction_date) || !reference || !["in", "out"].includes(direction) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) throw new Error(label("statementFormat"));
          return { uuid: crypto.randomUUID(), transaction_date, reference, direction, amount };
        });
        await onSave({ uuid: values.uuid, account_id: Number(values.account_id), evidence_uuid: evidence, lines: rows }); return;
      }
      const payload: Record<string, unknown> = {};
      const ids = [...(saleKind ? ["apartment_sale_id"] : []), ...(contractorKind ? ["contract_id"] : []), ...(cashKind ? ["account_id"] : []), ...(projectKind ? ["project_id", "township_id"] : []), ...(kind === "apartment_cost" ? ["apartment_id"] : []), ...(kind === "expense_payment" ? ["expense_id", "expense_account_id", "project_id"] : []), ...(kind === "fiscal_close" ? ["period_id"] : []), ...(kind === "project_cost_payment" ? ["source_operation_id"] : []), ...(kind === "opening_inventory" ? ["warehouse_id", "material_id"] : [])];
      ids.forEach(key => { if (values[key]) payload[key] = Number(values[key]); });
      if (amountKind) payload.amount_usd = values.amount_usd;
      if (projectKind) { payload.phase = values.phase || ""; payload.block_name = values.block_name || ""; payload.building = values.building || ""; payload.cost_category = values.cost_category || "other"; }
      if (kind === "sale_cancellation") payload.keys_returned = values.keys_returned === "yes";
      if (kind === "adjustment") payload.lines = lines;
      await onSave({ uuid: values.uuid, kind, entry_date: values.entry_date, reference: values.reference, description: values.description, evidence_uuid: evidence, payload });
    } catch (reason) { setError(reason instanceof Error ? reason.message : label("error")); }
  }
  return <form onSubmit={submit} className="space-y-4">
    <p className="text-sm text-slate-500">{label(statement ? "statementFormat" : "operationHelp")}</p>
    {!statement && !lockedKind && <FormField type="select" label={label("type")} value={kind} options={kinds.map(key => ({ value: key, label: label(key) }))} onChange={value => setKind(String(value))} />}
    {kind === "apartment_cost" && !statement && <p className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm leading-6 text-blue-900 dark:border-blue-800 dark:bg-blue-950/20 dark:text-blue-200">{label("apartmentCostHelp")}</p>}
    {kind === "fiscal_close" && !statement && <p className="text-sm text-amber-700 dark:text-amber-300">{label("closingDateHelp")}</p>}
    {kind === "fiscal_close" && !statement && closingPeriods.length === 0 && <div data-testid="closing-period-empty" role="status" className="space-y-2 rounded-xl border border-amber-300 p-4 text-sm text-amber-800 dark:border-amber-700 dark:text-amber-300">
      <p>{label("noClosingPeriods")}</p>
      {workspace.periods?.map(row => <p key={String(row.uuid)}>{String(row.name)}: {label("end")} {String(row.end_date)} ({label(String(row.status))})</p>)}
    </div>}
    <div className="grid gap-4 sm:grid-cols-2">
      {!statement && <><FormField type="date" label={label("date")} value={values.entry_date} required onChange={value => set("entry_date", value)} /><FormField label={label("reference")} value={values.reference} required onChange={value => set("reference", value)} /></>}
      {saleKind && !statement && select("apartment_sale_id", "sale", workspace.sales, "sale_id")}
      {kind === "project_cost_payment" && !statement && select("source_operation_id", "project_cost", workspace.operations?.filter(row => row.kind === "project_cost" && row.status === "posted"), "reference")}
      {kind === "opening_inventory" && !statement && <>{select("material_id", "materials", workspace.materials)}{select("warehouse_id", "warehouse", workspace.warehouses)}</>}
      {contractorKind && !statement && select("contract_id", "contract", workspace.contracts?.filter(row => row.currency_code === "USD" && ["active", "completed"].includes(String(row.status))), "contract_number")}
      {(cashKind || statement) && select("account_id", "paymentAccount", workspace.accounts?.map(row => ({ ...row, name: `${row.name} (${row.currency}) - ${row.current_balance}` })))}
      {projectKind && !statement && <>{select("project_id", "project", workspace.projects)}{select("township_id", "township", workspace.townships.filter(row => String(row.project_id) === String(values.project_id)), "name", false)}<FormField label={label("phase")} value={values.phase || ""} onChange={value => set("phase", value)} /><FormField label={label("building")} value={values.building || ""} onChange={value => set("building", value)} /><FormField type="select" label={label("category")} value={values.cost_category || "other"} options={costCategories.map(key => ({ value: key, label: label(key) }))} onChange={value => set("cost_category", value)} /></>}
      {kind === "apartment_cost" && !statement && select("apartment_id", "apartment", workspace.apartments?.filter(row => String(row.project_id) === String(values.project_id) && !row.cost_finalized), "apartment_code")}
      {projectKind && !statement && <FormField label={label("block")} value={values.block_name || ""} onChange={value => set("block_name", value)} />}
      {kind === "expense_payment" && !statement && <>{select("expense_id", "expense", workspace.expenses_register, "expense_number")}{select("expense_account_id", "account", workspace.ledger_accounts?.filter(row => row.type === "expense"))}{select("project_id", "project", workspace.projects, "name", false)}</>}
      {kind === "fiscal_close" && !statement && <FormField type="select" label={label("periods")} value={values.period_id || ""} required options={option(closingPeriods)} onChange={value => {
        const period = workspace.periods?.find(row => String(row.id) === String(value));
        setValues(old => ({ ...old, period_id: value, ...(period ? { entry_date: String(period.end_date) } : {}) }));
      }} />}
      {amountKind && !statement && <FormField type="number" label={label("amount")} value={values.amount_usd || ""} required onChange={value => set("amount_usd", value)} />}
      {kind === "sale_cancellation" && !statement && <FormField type="select" label={label("keysReturned")} value={values.keys_returned || "no"} options={[{ value: "no", label: label("no") }, { value: "yes", label: label("yes") }]} onChange={value => set("keys_returned", value)} />}
    </div>
    {!statement && <FormField type="textarea" label={label("description")} value={values.description} required onChange={value => set("description", value)} />}
    {statement && <FormField type="textarea" label={label("statementRows")} value={statementText} required onChange={value => setStatementText(String(value))} />}
    {kind === "adjustment" && !statement && <div className="space-y-3">{lines.map((line, index) => <div key={index} className="grid gap-3 sm:grid-cols-3"><FormField type="select" label={label("account")} value={line.ledger_account_id} options={option(workspace.ledger_accounts?.filter(row => !row.payment_account_id && !["1100", "1110"].includes(String(row.code))))} required onChange={value => setLines(old => old.map((r, i) => i === index ? { ...r, ledger_account_id: String(value) } : r))} />{(["debit", "credit"] as const).map(key => <FormField key={key} type="number" label={label(key)} value={line[key]} onChange={value => setLines(old => old.map((r, i) => i === index ? { ...r, [key]: String(value) } : r))} />)}</div>)}<button type="button" className="text-blue-600" onClick={() => setLines(old => [...old, { ledger_account_id: "", debit: "0.00", credit: "0.00" }])}>{label("addLine")}</button></div>}
    <DocumentFileDropzone multiple={false} files={files} onFilesChange={setFiles} onRemoveFile={() => setFiles([])} onClearFiles={() => setFiles([])} disabled={busy} showSummary={false} title={label("evidence")} subtitle={label("evidenceHelp")} />
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <button type="submit" disabled={busy || (!statement && kind === "fiscal_close" && !selectedClosingPeriod)} className="rounded-xl bg-blue-600 px-5 py-2.5 text-white disabled:opacity-40">{label(statement ? "save" : "submitApproval")}</button>
  </form>;
}
