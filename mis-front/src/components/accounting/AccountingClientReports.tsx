"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { db, ensureLocalDatabaseOpen } from "@/db/localDB";
import { accountingOwner, accountingError, type AccountingRow, type AccountingWorkspace } from "@/modules/accounting/accounting.repo";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { SalesPerformanceTable } from "./SalesPerformanceTable";
import { useLanguage } from "../../../app/context/LanguageContext";

type Report = {
  generated_at: string; dimensions: AccountingRow[]; banks: AccountingRow[]; sales: AccountingRow[]; daily: AccountingRow[];
  cash_transactions: AccountingRow[]; costs: AccountingRow[]; pending_approvals: AccountingRow[]; unallocated_lines: number;
  summary: Record<string, string | null>; monthly: { summary: Record<string, string>; trial_balance: AccountingRow[] };
  aging: { customers: AccountingRow[]; suppliers: AccountingRow[] };
  cash_flows: { rows: AccountingRow[] }; project_profitability: AccountingRow[];
};
type Scope = { project_id: string; phase: string; block_name: string; building: string };
const blank: Scope = { project_id: "", phase: "", block_name: "", building: "" };

export function AccountingClientReports({ mode, workspace, from, to }: { mode: "ceo" | "sales" | "project"; workspace: AccountingWorkspace; from: string; to: string }) {
  const { t, tr, isDari } = useLanguage();
  const text = (key: string) => t(`accounting.${key}`, key);
  const money = (value: unknown) => value === null ? "-" : new Intl.NumberFormat(isDari ? "fa-AF" : "en-US", { style: "currency", currency: "USD" }).format(Number(value || 0));
  const [scope, setScope] = useState<Scope>(blank);
  const [applied, setApplied] = useState<Scope>(blank);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    const owner = accountingOwner();
    const key = `accounting-client:${owner}:${from}:${to}:${JSON.stringify(applied)}`;
    async function load() {
      setLoading(true); setError("");
      try {
        await ensureLocalDatabaseOpen();
        const saved = await db.api_cache.get(key);
        if (active && accountingOwner() === owner) setReport(saved?.data as Report || null);
        if (!navigator.onLine) return;
        const params = { from, to, ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)) };
        const response = await api.get<{ data: Report }>("/api/accounting/client-reports", { params, timeout: 30000 });
        if (!active || accountingOwner() !== owner) return;
        await db.api_cache.put({ key, data: response.data.data, updated_at: Date.now(), ttl_seconds: 365 * 86400 });
        setReport(response.data.data);
      } catch (reason) { if (active && navigator.onLine) setError(accountingError(reason)); }
      finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [from, to, applied, workspace.generated_at]);
  const column = (key: string, label: string, monetary = false): Column<AccountingRow> => ({ key, label: text(label), render: row => monetary ? money(row[key]) : tr(String(row[key] ?? "-")) });
  const table = (rows: AccountingRow[], columns: Column<AccountingRow>[]) => <>
    <div className="print:hidden"><DataTable data={rows} columns={columns} searchKeys={columns.map(c => String(c.key))} noHorizontalScroll /></div>
    <table className="hidden w-full print:table"><thead><tr>{columns.map(c => <th key={String(c.key)} className="border p-2 text-start">{c.label}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{columns.map(c => <td key={String(c.key)} className="border p-2">{c.render?.(row) ?? String(row[String(c.key)] ?? "-")}</td>)}</tr>)}</tbody></table>
  </>;
  const section = (title: string, rows: AccountingRow[], columns: Column<AccountingRow>[]) => <section className="min-w-0 space-y-3"><h3 className="font-semibold">{text(title)}</h3>{title === "salesPerformance" ? <SalesPerformanceTable rows={rows} columns={columns} /> : table(rows, columns)}</section>;
  const metric = (key: string, label: string, values = report?.summary) => <div key={key} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"><p className="text-sm text-slate-500">{text(label)}</p><p className="mt-2 text-xl font-semibold">{money(values?.[key])}</p></div>;
  const dimensions = report?.dimensions || [];
  const options = (key: keyof Scope, rows: AccountingRow[]) => [{ value: "", label: text("allProjects") }, ...Array.from(new Set(rows.map(r => String(r[key] || "")).filter(Boolean))).map(value => ({ value, label: value }))];
  const projectRows = dimensions.filter(r => !scope.project_id || String(r.project_id) === scope.project_id);
  const phaseRows = projectRows.filter(r => !scope.phase || r.phase === scope.phase);
  const blockRows = phaseRows.filter(r => !scope.block_name || r.block_name === scope.block_name);
  return <div className="min-w-0 space-y-6">
    <div className="print:hidden space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <p className="text-sm text-slate-500">{text("reportScope")}</p>
      <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <FormField type="select" label={text("project")} value={scope.project_id} options={[{ value: "", label: text("allProjects") }, ...workspace.projects.map(p => ({ value: String(p.id), label: String(p.name) }))]} onChange={value => setScope({ ...blank, project_id: String(value) })} />
        {mode === "project" && <>
          <FormField type="select" label={text("phase")} value={scope.phase} options={options("phase", projectRows)} onChange={value => setScope(old => ({ ...old, phase: String(value), block_name: "", building: "" }))} />
          <FormField type="select" label={text("block")} value={scope.block_name} options={options("block_name", phaseRows)} onChange={value => setScope(old => ({ ...old, block_name: String(value), building: "" }))} />
          <FormField type="select" label={text("building")} value={scope.building} options={options("building", blockRows)} onChange={value => setScope(old => ({ ...old, building: String(value) }))} />
        </>}
        <button disabled={loading} type="button" className="rounded-lg bg-blue-600 px-4 py-2.5 text-white disabled:opacity-40" onClick={() => setApplied({ ...scope })}>{text("apply")}</button>
      </div>
    </div>
    <p className="text-xs text-slate-500">{from} - {to} / {workspace.projects.find(p => String(p.id) === applied.project_id)?.name as string || text("allProjects")} / {[applied.phase, applied.block_name, applied.building].filter(Boolean).join(" / ")}</p>
    {error && <p role="alert" className="text-red-600">{isDari ? text("error") : error}</p>}
    {!report ? <p>{text(loading ? "waiting" : "noCache")}</p> : <>
      {mode === "project" && <>
        {report.unallocated_lines > 0 && <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">{text("unallocated")}</p>}
        <div className="grid gap-3 sm:grid-cols-3">{metric("total_cost", "totalCost")}{metric("revenue", "revenue")}{metric("gross_profit", "grossProfit")}{metric("net_profit", "netProfit")}{metric("cash_collected", "cashCollected")}{metric("receivable", "projectReceivable")}{metric("cost_per_sqm", "costPerSqm")}{metric("budget", "budget")}{metric("budget_variance", "variance")}</div>
        {section("costBreakdown", report.costs, [column("category", "category"), column("budget_usd", "budget", true), column("actual_usd", "actual", true), column("variance_usd", "variance", true)])}
      </>}
      {mode === "ceo" && <>
        <p className="text-xs text-slate-500">{text("liveAccountsNote")}</p>
        {section("bankBalances", report.banks, [column("name", "account"), column("currency", "currency"), column("current_balance", "balance"), column("book_balance_usd", "balance", true)])}
        {section("daily", report.daily, [column("date", "date"), column("cash_received", "cash_received", true), column("cash_paid", "cash_paid", true), column("sales", "total_sales", true), column("collections", "cashCollected", true), column("expenses", "expenses", true), column("bank_transactions", "bankTransactions")])}
        {section("bankTransactions", report.cash_transactions, [column("entry_date", "date"), column("name", "account"), column("source_reference", "reference"), column("debit", "debit", true), column("credit", "credit", true)])}
        {section("sourceApproval", report.pending_approvals, [column("entry_date", "date"), column("reference", "reference"), column("kind", "type"), column("created_by", "createdBy")])}
        <h3 className="font-semibold">{text("monthly")}</h3>
        <div className="grid gap-3 sm:grid-cols-3">{["revenue", "expenses", "profit", "assets", "liabilities", "equity", "net_cash_movement"].map(key => metric(key, key, report.monthly.summary))}</div>
        {section("trial", report.monthly.trial_balance, [column("code", "code"), column("name", "account"), column("debit_balance", "debitBalance", true), column("credit_balance", "creditBalance", true)])}
        {section("customerAging", report.aging.customers, [column("name", "customer"), column("reference", "reference"), column("amount_usd", "amount", true)])}
        {section("supplierAging", report.aging.suppliers, [column("name", "supplier"), column("reference", "reference"), column("amount_usd", "amount", true)])}
        {section("cashFlow", report.cash_flows.rows, [column("entry_date", "date"), column("name", "account"), column("category", "category"), column("net_usd", "amount", true)])}
        {section("projectProfitability", report.project_profitability, [column("name", "project"), column("total_cost_usd", "totalCost", true), column("revenue_usd", "revenue", true), column("profit_usd", "netProfit", true), column("cash_collected_usd", "cashCollected", true), column("receivable_usd", "projectReceivable", true)])}
        {section("costBreakdown", report.costs, [column("category", "category"), column("budget_usd", "budget", true), column("actual_usd", "actual", true), column("variance_usd", "variance", true)])}
      </>}
      {(mode === "sales" || mode === "ceo") && section("salesPerformance", report.sales, [column("sale_id", "sale"), column("sale_date", "date"), column("building", "building"), column("block", "block"), column("apartment", "apartment"), column("unit", "unit"), column("customer", "customer"), column("sale_price", "amount", true), column("paid", "paid", true), column("remaining", "remaining", true), column("salesperson", "salesperson"), column("commission", "commission", true), column("company_share", "companyShare", true), column("municipality_share", "municipalityShare", true), column("status", "status"), { key: "payments", label: text("paymentHistory"), render: row => <div className="space-y-2">{((row.payments || []) as AccountingRow[]).map((p, i) => <p key={i}>{String(p.date).slice(0, 10)} / {money(p.amount)} / {tr(String(p.method || "-"))}</p>)}<Link href={`/apartment-sale-financial?uuid=${row.uuid}`} className="text-blue-600 print:hidden">{text("view")}</Link></div> }])}
    </>}
  </div>;
}
