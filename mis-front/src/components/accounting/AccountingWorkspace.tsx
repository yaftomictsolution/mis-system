"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useSelector } from "react-redux";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { PageHeader } from "@/components/ui/PageHeader";
import { Modal } from "@/components/ui/modal";
import { FormField } from "@/components/ui/FormField";
import { useLanguage } from "../../../app/context/LanguageContext";
import type { RootState } from "@/store/store";
import type { AccountingLabel } from "@/i18n/messages/accounting";
import { AccountingForm, today, type AccountingFormKind } from "./AccountingForm";
import { AccountingOperationForm } from "./AccountingOperationForm";
import { AccountingRequestDetails } from "./AccountingRequestDetails";
import { AccountingClientReports } from "./AccountingClientReports";
import { TaxCenter } from "./TaxCenter";
import { downloadAccountingEvidence } from "@/modules/accounting/accounting.repo";
import { accountingAction, accountingDrafts, accountingError, cachedAccounting, discardAccountingDraft, loadAccounting, saveAccountingDraft, syncAccountingDrafts, type AccountingFilter, type AccountingRow, type AccountingWorkspace as Workspace } from "@/modules/accounting/accounting.repo";
import type { AccountingDraftRow } from "@/db/localDB";

type Mode = "accounting" | "procurement" | "costing" | "chart";
type Editor = { kind: AccountingFormKind; record?: AccountingRow; target?: string };
const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-[#12121a] dark:text-slate-200 dark:hover:bg-slate-800";
const panel = "rounded-2xl border border-slate-200 bg-white p-5 dark:border-[#2a2a3e] dark:bg-[#12121a]";
const formTitle: Record<AccountingFormKind, AccountingLabel> = { accounts: "newAccount", journals: "newJournal", periods: "newPeriod", reconciliations: "newReconciliation", orders: "newOrder", invoices: "newInvoice", budgets: "newBudget", payment: "payment", operations: "newOperation", "statement-lines": "newStatement" };

export default function AccountingWorkspace({ mode = "accounting" }: { mode?: Mode }) {
  const searchParams = useSearchParams();
  const requestedExpense = searchParams.get("expense");
  const requestedOperation = searchParams.get("request");
  const openedExpense = useRef("");
  const { t, isDari, dir, tr } = useLanguage();
  const label = (key: string) => t(`accounting.${key}`, key);
  const user = useSelector((state: RootState) => state.auth.user);
  const can = (permission: string) => Boolean(user?.roles?.includes("Admin") || user?.permissions.includes(permission));
  const allowed = mode === "procurement" ? ["accounting.view", "purchase_orders.create", "purchase_orders.approve", "supplier_invoices.manage", "supplier_invoices.approve", "supplier_invoices.pay"].some(can) : can("accounting.view");
  const [filters, setFilters] = useState<AccountingFilter>({ from: `${today().slice(0, 7)}-01`, to: today(), project_id: "" });
  const [applied, setApplied] = useState(filters);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [drafts, setDrafts] = useState<AccountingDraftRow[]>([]);
  const [tab, setTab] = useState<AccountingLabel>(mode === "procurement" ? "orders" : mode === "costing" ? "budgets" : mode === "chart" ? "chart" : "overview");
  const [revision, setRevision] = useState(0);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [detail, setDetail] = useState<AccountingRow | null>(null);
  const [reopenTarget, setReopenTarget] = useState<AccountingRow | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenError, setReopenError] = useState("");
  const [split, setSplit] = useState<{ row: AccountingRow; end_date: string; reason: string; request_uuid: string } | null>(null);
  const [splitError, setSplitError] = useState("");
  useEffect(() => {
    if (searchParams.get("tab") === "operations") setTab("operations");
  }, [searchParams]);
  useEffect(() => {
    const uuid = requestedExpense || requestedOperation;
    const request = requestedExpense ? workspace?.expense_requests?.find(row => row.uuid === uuid) : workspace?.operations?.find(row => row.uuid === uuid);
    if (uuid && request && openedExpense.current !== uuid) {
      openedExpense.current = uuid;
      setTab("operations");
      setDetail(request);
    }
    setDetail(current => current ? [...(workspace?.expense_requests || []), ...(workspace?.operations || []), ...(workspace?.orders || []), ...(workspace?.invoices || [])].find(row => row.uuid === current.uuid) || current : null);
  }, [workspace, requestedExpense, requestedOperation]);
  useEffect(() => {
    const update = () => { setOnline(navigator.onLine); setRevision(old => old + 1); };
    setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("accounting:changed", update);
    window.addEventListener("sync:complete", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("accounting:changed", update);
      window.removeEventListener("sync:complete", update);
    };
  }, []);
  useEffect(() => {
    if (!allowed || !user?.id) return;
    let active = true;
    async function refresh() {
      setLoading(true);
      try {
        const [cache, queue] = await Promise.all([cachedAccounting(applied), accountingDrafts()]);
        if (!active) return;
        setWorkspace(cache);
        setDrafts(queue);
        if (navigator.onLine) {
          const data = await loadAccounting(applied);
          if (active) setWorkspace(data);
        }
      } catch (reason) {
        if (active && navigator.onLine) setError(accountingError(reason));
      } finally { if (active) setLoading(false); }
    }
    void refresh();
    return () => { active = false; };
  }, [allowed, user?.id, applied, revision, requestedExpense, requestedOperation]);

  const money = (value: unknown) => new Intl.NumberFormat(isDari ? "fa-AF" : "en-US", { style: "currency", currency: "USD" }).format(Number(value || 0));
  const nameOf = (rows: AccountingRow[] = [], id: unknown) => tr(String(rows.find(row => String(row.id) === String(id))?.name || "-"));
  const status = (value: unknown) => label(String(value) === "paid" ? "paidStatus" : String(value));
  const actionButton = (text: string, operation: () => void, requiresOnline = true) => <button type="button" className={button} disabled={busy || (requiresOnline && !online)} onClick={operation}>{text}</button>;
  function open(kind: AccountingFormKind, record?: AccountingRow, target?: string) { setError(""); setMessage(""); setEditor({ kind, record, target }); }
  async function save(payload: Record<string, unknown>) {
    if (!editor) return;
    setBusy(true); setError(""); setMessage("");
    try {
      if (editor.kind === "payment") {
        await accountingAction(`invoices/${editor.target}/pay`, payload);
        setMessage("saved");
      } else {
        const result = await saveAccountingDraft(editor.kind, payload);
        if (result.error) { setError(result.error); return; }
        setMessage(result.queued ? "queued" : "saved");
      }
      setEditor(null);
      setRevision(old => old + 1);
    } catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }
  async function act(path: string, payload: Record<string, unknown> = {}, method: "post" | "delete" = "post", confirmation?: AccountingLabel) {
    if (confirmation && !window.confirm(label(confirmation))) return;
    setBusy(true); setError(""); setMessage("");
    try { await accountingAction(path, payload, method); setMessage("saved"); setRevision(old => old + 1); }
    catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }
  async function reopenPeriod() {
    if (!reopenTarget || !online || busy) return;
    setBusy(true); setReopenError(""); setError(""); setMessage("");
    try {
      await accountingAction(`periods/${reopenTarget.uuid}/reopen`, { confirmation: "REOPEN PERIOD", reason: reopenReason.trim() });
      setReopenTarget(null); setMessage("saved"); setRevision(old => old + 1);
    } catch (reason) { setReopenError(accountingError(reason)); }
    finally { setBusy(false); }
  }
  async function splitPeriod() {
    if (!split || !online || busy) return;
    setBusy(true); setSplitError(""); setError(""); setMessage("");
    try {
      await accountingAction(`periods/${split.row.uuid}/split`, { confirmation: "SPLIT PERIOD", request_uuid: split.request_uuid, end_date: split.end_date, reason: split.reason.trim() });
      setSplit(null); setMessage("periodSplit"); setRevision(old => old + 1);
    } catch (reason) { setSplitError(accountingError(reason)); }
    finally { setBusy(false); }
  }
  const tabs: AccountingLabel[] = mode === "procurement" ? ["orders", "invoices", "vouchers"] : mode === "costing" ? ["projectDrilldown", "budgets", "actuals", "projectProfitability", "operations"] : mode === "chart" ? ["chart"] : ["overview", "ceoReports", "salesRegister", "operations", "taxes", "chart", "journals", "ledger", "trial", "profitLoss", "balanceSheet", "cashFlow", "aging", "periods", "reconciliation", "statementLines"];
  const title = mode === "procurement" ? "procurement" : mode === "costing" ? "costing" : mode === "chart" ? "chart" : "title";
  const subtitle = mode === "procurement" ? "procurementHelp" : mode === "costing" ? "costingHelp" : mode === "chart" ? "chartHelp" : "subtitle";
  const report = workspace?.report;
  const expenseIds = new Set(workspace?.expense_requests?.map(row => Number(row.id)));
  const requests = [...(workspace?.expense_requests || []), ...(workspace?.operations || []).filter(row => row.kind !== "expense_payment" || !expenseIds.has(Number((row.payload as AccountingRow | undefined)?.expense_id)))];
  const reviewButtons = (row: AccountingRow) => {
    const isExpense = row.source_module === "expenses";
    const isPending = ["draft", "approved"].includes(String(row.status));
    const isOtherUser = Number(row.created_by) !== Number(user?.id);
    if (!isPending || !isOtherUser || !can("accounting.post")) return null;
    if (row.kind === "fiscal_close" && !can("accounting.close")) return null;
    return <>
      {actionButton(label("approveProcess"), () => { void act(isExpense ? `expense-requests/${row.uuid}/approve` : `operations/${row.uuid}/approve-and-process`, isExpense ? { review_token: row.review_token } : {}, "post", "confirmApproveProcess"); })}
      {row.status === "draft" && actionButton(label("reject"), () => {
        if (isExpense) {
          const reason = window.prompt(label("rejectionReason"));
          if (reason === null) return;
          void act(`expense-requests/${row.uuid}/reject`, { review_token: row.review_token, reason });
        } else { void act(`operations/${row.uuid}/reject`); }
      })}
    </>;
  };
  const trial = report?.trial_balance || [];
  const table = (rows: AccountingRow[], columns: Column<AccountingRow>[], extra?: { onView?: (row: AccountingRow) => void; onEdit?: (row: AccountingRow) => void; onDelete?: (row: AccountingRow) => void; canDelete?: (row: AccountingRow) => boolean }) => <>
    <div className="print:hidden"><DataTable data={rows} columns={columns} searchKeys={columns.filter(col => col.key !== "actions").map(col => String(col.key))} noHorizontalScroll {...extra} /></div>
    <table className="hidden w-full border-collapse text-start print:table"><thead><tr>{columns.filter(col => col.key !== "actions").map(col => <th key={String(col.key)} className="border-b p-2 text-start">{col.label}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{columns.filter(col => col.key !== "actions").map(col => <td key={String(col.key)} className="border-b p-2">{col.render ? col.render(row) : tr(String(row[String(col.key)] ?? "-"))}</td>)}</tr>)}</tbody></table>
  </>;
  const col = (key: string, text: AccountingLabel, render?: (row: AccountingRow) => ReactNode): Column<AccountingRow> => ({ key, label: label(text), render: render || (row => tr(String(row[key] ?? "-"))) });
  const amountCol = (key: string, text: AccountingLabel) => col(key, text, row => money(row[key]));
  const projectCol = col("project_id", "project", row => nameOf(workspace?.projects, row.project_id));
  const journalColumns = [col("entry_date", "date"), col("number", "number"), col("description", "description"), col("source_type", "source", row => status(row.source_type)), col("status", "status", row => status(row.status))];
  const reportColumns = [col("code", "code"), col("name", "account"), amountCol("debit_balance", "debitBalance"), amountCol("credit_balance", "creditBalance")];
  const dashboardMetrics = ["cash", "bank", "receivables", "payables", "total_sales", "collections_month", "expenses_month", "project_costs", "revenue", "expenses", "profit", "net_cash_movement", "municipality_payable", "customer_municipality_due", "customer_advances", "unclassified"];
  const metricCards = (keys: string[]) => <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{keys.map(key => <div key={key} className={panel}><p className="text-sm text-slate-500 dark:text-slate-400">{label(key)}</p><p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{money(report?.summary[key])}</p></div>)}</div>;
  const selectedProjects = (rows: AccountingRow[]) => rows.filter(row => !applied.project_id || String(row.project_id) === applied.project_id);
  let content: ReactNode = null;
  if (workspace) {
    if (["ceoReports", "salesRegister", "projectDrilldown"].includes(tab)) content = <AccountingClientReports key={tab} mode={tab === "ceoReports" ? "ceo" : tab === "salesRegister" ? "sales" : "project"} workspace={workspace} from={applied.from} to={applied.to} />;
    if (tab === "overview") content = <div className="space-y-5">{metricCards(dashboardMetrics)}<p>{label("outstanding_approvals")}: {String(report?.summary.outstanding_approvals || 0)}</p>{Number(report?.summary.uncosted_sales) > 0 && <p className="text-amber-700 dark:text-amber-300">{label("uncostedWarning")}</p>}<p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-200">{label("salePolicy")}</p></div>;
    if (tab === "taxes") content = <TaxCenter from={applied.from} to={applied.to} projectId={applied.project_id} accounts={workspace.accounts || []} online={online} canManage={can("accounting.manage")} canPost={can("accounting.post")} onChanged={() => setRevision(old => old + 1)} />;
    if (tab === "operations") content = <div className="space-y-4"><p className="text-sm text-slate-500">{label("operationHelp")}</p>{can("accounting.manage") && actionButton(label("newOperation"), () => open("operations"), false)}{table(requests, [col("entry_date", "date"), col("kind", "type", row => label(String(row.kind))), col("reference", "reference"), col("requester_name", "createdBy", row => String(row.requester_name || row.created_by || "-")), col("request_amount", "amount", row => { const payload = row.payload as AccountingRow | undefined; const expense = payload?.expense_details as AccountingRow | undefined; return expense ? `${expense.amount} ${expense.currency}` : payload?.amount_usd ? money(payload.amount_usd) : "-"; }), col("status", "status", row => row.status === "draft" ? label("waitingApproval") : status(row.status)), col("actions", "actions", row => <div className="flex flex-wrap gap-2">
      {actionButton(label("view"), () => setDetail(row), false)}
      {Boolean(row.evidence_uuid) && actionButton(label("evidence"), () => { void downloadAccountingEvidence(String(row.evidence_uuid)).catch(reason => setError(accountingError(reason))); }, false)}
      {reviewButtons(row)}
      {row.source_module === "expenses" && <Link href="/expenses" className={button}>{label("expense")}</Link>}
      {row.source_module !== "expenses" && row.status === "draft" && Number(row.created_by) === user?.id && can("accounting.manage") && actionButton(label("delete"), () => { void act(`operations/${row.uuid}`, {}, "delete", "confirmDelete"); })}
    </div>)])}</div>;
    if (tab === "aging") content = <div className="space-y-6"><h3>{label("customerAging")}</h3>{table(report?.aging?.customers || [], [col("name", "name"), col("reference", "reference"), amountCol("amount_usd", "amount"), ...(["current", "days_1_30", "days_31_60", "days_61_90", "days_91_plus"] as AccountingLabel[]).map(key => amountCol(key, key))])}<h3>{label("supplierAging")}</h3>{table(report?.aging?.suppliers || [], [col("name", "name"), col("reference", "reference"), col("due_date", "dueDate"), amountCol("amount_usd", "amount"), col("bucket", "bucket", row => label(String(row.bucket)))])}</div>;
    if (tab === "projectProfitability") content = table(selectedProjects(workspace.project_profitability || []), [projectCol, amountCol("total_cost_usd", "totalCost"), amountCol("revenue_usd", "revenue"), amountCol("profit_usd", "profit"), amountCol("cash_collected_usd", "collected"), amountCol("receivable_usd", "receivables"), amountCol("cost_per_sqm", "costPerSqm")]);
    if (tab === "statementLines") content = <div className="space-y-4">{can("accounting.manage") && actionButton(label("newStatement"), () => open("statement-lines"), false)}{table(workspace.statement_lines || [], [col("transaction_date", "date"), col("account_id", "account", row => nameOf(workspace.accounts, row.account_id)), col("reference", "reference"), col("direction", "type"), col("amount", "amount"), col("matched_transaction_id", "transaction"), col("actions", "actions", row => !row.matched_transaction_id && can("accounting.manage") ? <FormField type="select" label={label("match")} value="" options={workspace.cash_transactions?.filter(tx => tx.account_id === row.account_id && tx.direction === row.direction && String(tx.transaction_date).slice(0, 10) === row.transaction_date && Number(tx.amount) === Number(row.amount) && !workspace.statement_lines?.some(line => line.matched_transaction_id === tx.id)).map(tx => ({ value: Number(tx.id), label: `${tx.id} - ${tx.description}` }))} onChange={value => { if (value) void act(`statement-lines/${row.uuid}/match`, { transaction_id: Number(value) }); }} /> : label("matched"))])}</div>;
    if (tab === "chart") content = <div className="space-y-4">{can("accounting.manage") && actionButton(label("newAccount"), () => open("accounts"), false)}{table(workspace.ledger_accounts || [], [col("code", "code"), col("name", "name"), col("type", "type", row => label(row.type === "revenue" ? "revenueType" : String(row.type))), col("parent_id", "parent", row => nameOf(workspace.ledger_accounts, row.parent_id))])}</div>;
    if (tab === "journals") content = <div className="space-y-4"><p className="text-sm text-slate-500">{label("makerChecker")}</p>{can("accounting.manage") && actionButton(label("newJournal"), () => open("journals"), false)}{table(workspace.entries || [], [...journalColumns, col("actions", "actions", row => <div className="flex flex-wrap gap-2">
      {actionButton(label("view"), () => setDetail(row), false)}
      {row.status === "draft" && Number(row.created_by) !== user?.id && can("accounting.post") && actionButton(label("post"), () => { void act(`journals/${row.uuid}/post`); })}
      {row.status === "draft" && Number(row.created_by) === user?.id && can("accounting.manage") && actionButton(label("delete"), () => { void act(`journals/${row.uuid}`, {}, "delete", "confirmDelete"); })}
      {row.status === "posted" && row.source_type === "manual" && can("accounting.post") && !workspace.entries?.some(entry => entry.reversal_of_id === row.id) && actionButton(label("reverse"), () => { void act(`journals/${row.uuid}/reverse`, { date: today(), reason: `${row.number}: ${label("reverse")}` }, "post", "confirmReverse"); })}
    </div>)])}</div>;
    if (tab === "ledger") content = table(report?.ledger || [], [col("entry_date", "date"), col("number", "number"), col("name", "account"), col("source_reference", "reference"), amountCol("debit", "debit"), amountCol("credit", "credit"), projectCol]);
    if (tab === "trial") content = table(trial, reportColumns);
    if (tab === "profitLoss") content = <div className="space-y-5">{metricCards(["revenue", "expenses", "profit"])}{table(trial.filter(row => ["revenue", "expense"].includes(String(row.type))).map(row => {
      const lines = report?.ledger.filter(line => line.code === row.code && line.source_type !== "fiscal_close") || [];
      const net = lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0);
      return { ...row, period_amount: row.type === "revenue" ? -net : net };
    }), [col("code", "code"), col("name", "account"), amountCol("period_amount", "amount")])}</div>;
    if (tab === "balanceSheet") content = <div className="space-y-5">{metricCards(["assets", "liabilities", "equity", "retained_profit", "balance_sheet_difference"])}{table(trial.filter(row => ["asset", "liability", "equity"].includes(String(row.type))), [col("code", "code"), col("name", "account"), col("type", "type", row => status(row.type)), amountCol("balance", "balance")])}</div>;
    if (tab === "cashFlow") content = <div className="space-y-5">{metricCards(["net_cash_movement", "cash", "bank"])}<div className="grid gap-3 sm:grid-cols-4">{Object.entries(report?.cash_flows?.totals || {}).map(([key, amount]) => <div key={key} className={panel}>{label(key)}<p className="text-xl font-semibold">{money(amount)}</p></div>)}</div>{table(report?.cash_flows?.rows || [], [col("entry_date", "date"), col("name", "account"), col("source_reference", "reference"), col("category", "category", row => label(String(row.category))), amountCol("net_usd", "amount")])}</div>;
    if (tab === "periods") content = <div data-testid="accounting-periods" data-no-auto-translate="true" className="space-y-4">
      <p className="text-sm text-slate-500 dark:text-slate-400">{label("periodHelp")}</p>
      {can("accounting.close") && actionButton(label("newPeriod"), () => open("periods"))}
      {table(workspace.periods || [], [col("name", "name"), col("start_date", "start"), col("end_date", "end"), col("status", "status", row => status(row.status)), col("actions", "actions", row => <div className="flex flex-wrap items-center gap-2">
        {row.status === "open" && can("accounting.close") && actionButton(label("lockPeriod"), () => { void act(`periods/${row.uuid}/close`, { confirmation: "CLOSE PERIOD" }, "post", "confirmClose"); })}
        {row.status === "open" && String(row.start_date) <= today() && String(row.end_date) > today() && can("accounting.close") && actionButton(label("splitPeriod"), () => { setSplitError(""); setSplit({ row, end_date: today(), reason: "", request_uuid: crypto.randomUUID() }); })}
        {row.status === "closed" && Boolean(row.can_reopen) && can("accounting.close") && actionButton(label("reopenPeriod"), () => { setReopenReason(""); setReopenError(""); setReopenTarget(row); })}
        {row.status === "closed" && Boolean(row.reopen_block) && <p className="text-xs text-amber-700 dark:text-amber-300">{label(String(row.reopen_block))}</p>}
        {Array.isArray(row.reopening_history) && row.reopening_history.length > 0 && actionButton(label("reopenHistory"), () => setDetail(row), false)}
        {Array.isArray(row.calendar_history) && row.calendar_history.length > 0 && actionButton(label("calendarHistory"), () => setDetail(row), false)}
      </div>)])}
    </div>;
    if (tab === "reconciliation") content = <div className="space-y-4"><p className="text-sm text-slate-500">{label("nativeCurrency")}</p>{can("accounting.manage") && actionButton(label("newReconciliation"), () => open("reconciliations"), false)}{table(workspace.reconciliations || [], [col("account_id", "account", row => `${nameOf(workspace.accounts, row.account_id)} (${workspace.accounts?.find(account => account.id === row.account_id)?.currency || ""})`), col("statement_date", "date"), col("statement_balance", "statementBalance"), col("book_balance", "bookBalance"), col("difference", "difference"), col("status", "status", row => status(row.status))])}</div>;
    if (tab === "orders") content = <div className="space-y-4"><Link href="/purchase-requests" className="block text-sm text-blue-600">{label("openPurchaseRequests")}</Link>{can("purchase_orders.create") && actionButton(label("newOrder"), () => open("orders"), false)}{table(selectedProjects(workspace.orders), [col("number", "number"), col("vendor_id", "supplier", row => nameOf(workspace.vendors, row.vendor_id)), projectCol, amountCol("total_usd", "amount"), col("status", "status", row => status(row.status)), col("actions", "actions", row => <div className="flex flex-wrap gap-2">{actionButton(label("view"), () => setDetail(row), false)}{row.status === "draft" && Number(row.created_by) !== user?.id && can("purchase_orders.approve") && actionButton(label("approve"), () => { void act(`orders/${row.uuid}/approve`); })}{row.status === "draft" && Number(row.created_by) === user?.id && can("purchase_orders.create") && actionButton(label("delete"), () => { void act(`orders/${row.uuid}`, {}, "delete", "confirmDelete"); })}</div>)])}</div>;
    if (tab === "invoices") content = <div className="space-y-4">{can("supplier_invoices.manage") && actionButton(label("newInvoice"), () => open("invoices"), false)}{table(selectedProjects(workspace.invoices), [col("invoice_number", "invoiceNumber"), col("vendor_id", "supplier", row => nameOf(workspace.vendors, row.vendor_id)), col("due_date", "dueDate"), amountCol("amount_usd", "amount"), amountCol("paid_usd", "paid"), col("remaining", "remaining", row => money(Number(row.amount_usd) - Number(row.paid_usd))), col("status", "status", row => status(row.status)), col("actions", "actions", row => <div className="flex flex-wrap gap-2">
      {actionButton(label("view"), () => setDetail(row), false)}
      {row.status === "draft" && Number(row.created_by) !== user?.id && can("supplier_invoices.approve") && actionButton(label("approve"), () => { void act(`invoices/${row.uuid}/approve`); })}
      {["approved", "partial"].includes(String(row.status)) && can("supplier_invoices.pay") && actionButton(label("payment"), () => open("payment", { amount_usd: Number(row.amount_usd) - Number(row.paid_usd) }, String(row.uuid)))}
      {row.status === "draft" && Number(row.created_by) === user?.id && can("supplier_invoices.manage") && actionButton(label("delete"), () => { void act(`invoices/${row.uuid}`, {}, "delete", "confirmDelete"); })}
    </div>)])}</div>;
    if (tab === "vouchers") content = table(workspace.payments, [col("uuid", "number"), col("payment_date", "date"), col("supplier_invoice_id", "invoiceNumber", row => String(workspace.invoices.find(invoice => invoice.id === row.supplier_invoice_id)?.invoice_number || "-")), col("document_reference", "reference"), amountCol("amount_usd", "amount")]);
    if (tab === "budgets") content = <div className="space-y-4"><p className="text-sm text-slate-500">{label("scopeHelp")}</p>{can("project_budgets.manage") && actionButton(label("newBudget"), () => open("budgets"), false)}{table(selectedProjects(workspace.budgets || []), [projectCol, col("township_id", "township", row => nameOf(workspace.townships, row.township_id)), col("phase", "phase"), col("building", "building"), col("cost_category", "category", row => status(row.cost_category)), amountCol("amount_usd", "budget"), col("area_sqm", "area")], can("project_budgets.manage") ? { onEdit: row => open("budgets", row), onDelete: row => { void act(`budgets/${row.uuid}`, {}, "delete", "confirmBudget"); } } : {})}</div>;
    if (tab === "actuals") content = table(selectedProjects(workspace.project_costs || []), [projectCol, col("township_id", "township", row => nameOf(workspace.townships, row.township_id)), col("phase", "phase"), col("building", "building"), col("cost_category", "category", row => status(row.cost_category)), amountCol("budget_usd", "budget"), amountCol("actual_usd", "actual"), amountCol("variance_usd", "variance"), col("cost_per_sqm", "costPerSqm", row => {
      const budget = workspace.budgets?.find(item => item.project_id === row.project_id && item.township_id === row.township_id && item.phase === row.phase && item.building === row.building && item.cost_category === row.cost_category);
      return Number(budget?.area_sqm) > 0 ? money(Number(row.actual_usd) / Number(budget?.area_sqm)) : "-";
    })]);
  }
  if (!allowed) return <p className="p-8">{label("denied")}</p>;
  return <div id="accounting-workspace" className="mx-auto max-w-[1600px] space-y-5 p-4 sm:p-6 lg:p-8" dir={dir}>
    <PageHeader title={label(title)} subtitle={label(subtitle)}>{mode === "accounting" && can("accounting.close") && actionButton(label("initialize"), () => { void act("initialize", { confirmation: "INITIALIZE ACCOUNTING" }, "post", "initializeConfirm"); })}{actionButton(label("refresh"), () => { void syncAccountingDrafts().then(() => setRevision(old => old + 1)); })}</PageHeader>
    <p className="text-xs text-slate-500 dark:text-slate-400">{label(online ? "online" : "offline")} {workspace && <> · {label("updated")}: {new Date(workspace.generated_at).toLocaleString(isDari ? "fa-AF" : "en-US")}</>}</p>
    {!online && <p className="text-sm text-amber-700 dark:text-amber-300">{label("onlineOnly")}</p>}
    {message && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{label(message)}</p>}
    {error && !editor && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-200">{isDari ? tr(error) === error ? label("error") : tr(error) : error}</p>}
    <div className={`${panel} grid items-end gap-3 sm:grid-cols-4`}>
      <FormField type="date" label={label("from")} value={filters.from} onChange={value => setFilters(old => ({ ...old, from: String(value) }))} />
      <FormField type="date" label={label("to")} value={filters.to} onChange={value => setFilters(old => ({ ...old, to: String(value) }))} />
      <FormField type="select" label={label("project")} value={filters.project_id || ""} options={[{ value: "", label: label("allProjects") }, ...(workspace?.projects.map(row => ({ value: Number(row.id), label: String(row.name) })) || [])]} onChange={value => setFilters(old => ({ ...old, project_id: String(value) }))} />
      <button type="button" className={button} disabled={loading} onClick={() => setApplied({ ...filters })}>{label("apply")}</button>
    </div>
    {drafts.length > 0 && <section className={panel}><h2 className="mb-3 font-semibold">{label("pending")} ({drafts.length})</h2>{drafts.map(row => <div key={row.uuid} className="mb-3 flex flex-wrap items-center gap-3 text-sm"><span>{label(formTitle[row.path as AccountingFormKind] || "waiting")} · {row.last_error ? isDari ? label("error") : row.last_error : label("waiting")}</span>{actionButton(label("retry"), () => { void syncAccountingDrafts().then(() => setRevision(old => old + 1)); })}{actionButton(label("edit"), () => open(row.path as AccountingFormKind, row.payload as AccountingRow), false)}{actionButton(label("discard"), () => { if (window.confirm(label("confirmDiscard"))) void discardAccountingDraft(row.uuid); }, false)}</div>)}</section>}
    <nav className="flex flex-wrap gap-2" aria-label={label(title)}>{tabs.map(key => <button type="button" key={key} aria-current={tab === key ? "page" : undefined} className={tab === key ? "rounded-lg bg-blue-600 px-3 py-2 text-sm text-white" : button} onClick={() => setTab(key)}>{label(key)}</button>)}</nav>
    {workspace ? <section id="accounting-print" className="space-y-5"><div className="flex flex-wrap justify-between gap-3"><h2 className="text-lg font-semibold text-slate-900 dark:text-white">{label(tab)}</h2><button className={`${button} print:hidden`} onClick={() => window.print()}>{label("print")}</button></div><p className="text-xs text-slate-500">{applied.from} - {applied.to} · {label(title)}</p>{content}</section> : <p className={panel}>{label("noCache")}</p>}
    <Modal isOpen={Boolean(editor)} onClose={() => { if (!busy) setEditor(null); }} title={editor ? label(formTitle[editor.kind]) : ""} size="xl">{editor && workspace && <div className="space-y-3">{error && <p role="alert" className="text-red-600">{isDari ? tr(error) === error ? label("error") : tr(error) : error}</p>}{["operations", "statement-lines"].includes(editor.kind) ? <AccountingOperationForm key={String(editor.record?.uuid || editor.kind)} workspace={workspace} record={editor.record} statement={editor.kind === "statement-lines"} onSave={save} busy={busy} /> : <AccountingForm key={`${editor.kind}-${editor.target || editor.record?.uuid || "new"}`} kind={editor.kind} workspace={workspace} record={editor.record} onSave={save} busy={busy} />}<Link href="/documents" className="text-sm text-blue-600">{label("openDocuments")}</Link></div>}</Modal>
    <Modal isOpen={Boolean(reopenTarget)} onClose={() => { if (!busy) setReopenTarget(null); }} title={label("reopenPeriod")}>
      {reopenTarget && <form data-no-auto-translate="true" className="space-y-4" onSubmit={event => { event.preventDefault(); void reopenPeriod(); }}>
        <p className="font-semibold">{String(reopenTarget.name)}: {String(reopenTarget.start_date)} - {String(reopenTarget.end_date)}</p>
        <p className="text-sm text-slate-500 dark:text-slate-400">{label("reopenHelp")}</p>
        {String(reopenTarget.end_date) > today() && <p className="text-sm text-amber-700 dark:text-amber-300">{label("periodNotEnded")}</p>}
        <FormField type="textarea" label={label("reopenReason")} value={reopenReason} required onChange={value => setReopenReason(String(value))} />
        {reopenError && <p role="alert" className="text-sm text-red-600">{isDari ? tr(reopenError) === reopenError ? label("error") : tr(reopenError) : reopenError}</p>}
        <div className="flex flex-wrap gap-3"><button type="submit" className={button} disabled={busy || !online || reopenReason.trim().length < 5 || reopenReason.trim().length > 1000}>{label("reopenPeriod")}</button><button type="button" className={button} disabled={busy} onClick={() => setReopenTarget(null)}>{label("cancel")}</button></div>
      </form>}
    </Modal>
    <Modal isOpen={Boolean(split)} onClose={() => { if (!busy) setSplit(null); }} title={label("splitPeriod")}>
      {split && <form data-testid="split-period-form" data-no-auto-translate="true" className="space-y-4" onSubmit={event => { event.preventDefault(); void splitPeriod(); }}>
        <p className="font-semibold">{String(split.row.name)}: {String(split.row.start_date)} - {String(split.row.end_date)}</p>
        <p className="text-sm text-amber-700 dark:text-amber-300">{label("splitHelp")}</p>
        <FormField type="date" label={label("end")} value={split.end_date} required onChange={value => setSplit(old => old && { ...old, end_date: String(value) })} />
        <FormField type="textarea" label={label("splitReason")} value={split.reason} required onChange={value => setSplit(old => old && { ...old, reason: String(value) })} />
        {splitError && <p role="alert" className="text-sm text-red-600">{isDari ? tr(splitError) === splitError ? label("error") : tr(splitError) : splitError}</p>}
        <div className="flex flex-wrap gap-3"><button type="submit" className={button} disabled={busy || !online || split.reason.trim().length < 5 || split.reason.trim().length > 1000 || split.end_date < String(split.row.start_date) || split.end_date >= String(split.row.end_date) || split.end_date > today()}>{label("splitPeriod")}</button><button type="button" className={button} disabled={busy} onClick={() => setSplit(null)}>{label("cancel")}</button></div>
      </form>}
    </Modal>
    <Modal isOpen={Boolean(detail)} onClose={() => setDetail(null)} title={String(detail?.number || detail?.invoice_number || detail?.reference || "")} size="xl">{detail && <div className="space-y-4">
      <p>{String(detail.description || detail.document_reference || "")}</p>
      <p>{label("createdBy")}: {String(detail.created_by || "-")} · {label("postedBy")}: {String(detail.posted_by || detail.approved_by || "-")}</p>
      {Boolean(detail.evidence_uuid) && actionButton(label("evidence"), () => { void downloadAccountingEvidence(String(detail.evidence_uuid)).catch(reason => setError(accountingError(reason))); }, false)}
      {workspace && <AccountingRequestDetails row={detail} workspace={workspace} />}
      {detail.rejection_reason ? <p className="text-sm text-red-600">{label("rejectionReason")}: {String(detail.rejection_reason)}</p> : null}
      {Array.isArray(detail.evidence_uuids) && <div className="flex flex-wrap gap-2">{detail.evidence_uuids.map((uuid, index) => <span key={String(uuid)}>{actionButton(`${label("evidence")} ${index + 1}`, () => { void downloadAccountingEvidence(String(uuid)).catch(reason => setError(accountingError(reason))); }, false)}</span>)}</div>}
      {Boolean(detail.kind) && <div className="flex flex-wrap gap-2">{reviewButtons(detail)}</div>}
      {Boolean(detail.invoice_number) && <dl className="grid gap-3 sm:grid-cols-2">{[["supplier", nameOf(workspace?.vendors, detail.vendor_id)], ["order", String(workspace?.orders.find(row => row.id === detail.purchase_order_id)?.number || "-")], ["invoiceDate", String(detail.invoice_date)], ["dueDate", String(detail.due_date)], ["amount", money(detail.amount_usd)], ["remaining", money(Number(detail.amount_usd) - Number(detail.paid_usd))]].map(([key, value]) => <div key={key}><dt className="text-sm text-slate-500">{label(key)}</dt><dd>{value}</dd></div>)}</dl>}
      {Array.isArray(detail.lines) && table(detail.lines as AccountingRow[], [col("ledger_account_id", "account", row => nameOf(workspace?.ledger_accounts, row.ledger_account_id)), amountCol("debit", "debit"), amountCol("credit", "credit"), projectCol])}
      {Array.isArray(detail.items) && table(detail.items as AccountingRow[], [col("name", "item"), col("quantity", "quantity"), amountCol("unit_price", "unitPrice"), amountCol("total_usd", "amount")])}
      {Array.isArray(detail.reopening_history) && <section className="space-y-3"><h3 className="font-semibold">{label("reopenHistory")}</h3>{(detail.reopening_history as AccountingRow[]).map((row, index) => <div key={index} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"><p>{label("reopenReason")}: {String(row.reason)}</p><p className="text-sm text-slate-500 dark:text-slate-400">{label("reopenedBy")}: {String(row.reopened_by_name || row.reopened_by)} · {label("reopenedAt")}: {new Date(String(row.reopened_at)).toLocaleString(isDari ? "fa-AF" : "en-US")}</p></div>)}</section>}
      {Array.isArray(detail.calendar_history) && detail.calendar_history.length > 0 && <section className="space-y-3"><h3 className="font-semibold">{label("calendarHistory")}</h3>{(detail.calendar_history as AccountingRow[]).map((row, index) => <div key={index} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"><p>{label("splitReason")}: {String(row.reason)}</p><p>{label("end")}: {String(row.previous_end_date)} → {String(row.new_end_date)}</p><p className="text-sm text-slate-500 dark:text-slate-400">{label("changedBy")}: {String(row.changed_by)} · {new Date(String(row.changed_at)).toLocaleString(isDari ? "fa-AF" : "en-US")}</p></div>)}</section>}
    </div>}</Modal>
    <style>{`@media print { body { background: white !important; } body * { visibility: hidden; } .sidebar-shell, .topnav-shell, #accounting-workspace > :not(#accounting-print) { display: none !important; } .dashboard-shell, .dashboard-shell > div, .dashboard-main, #accounting-workspace { display: block !important; position: static !important; height: auto !important; min-height: 0 !important; overflow: visible !important; width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; background: white !important; } #accounting-print, #accounting-print * { visibility: visible; color: black !important; } #accounting-print { position: static !important; width: 100%; background: white; padding: 12px; } #accounting-print button, #accounting-print input, #accounting-print nav { display: none; } #accounting-print table { font-size: 10px; table-layout: fixed; } #accounting-print th, #accounting-print td { overflow-wrap: anywhere; } #accounting-print thead { display: table-header-group; } #accounting-print tr { break-inside: avoid; } @page { size: A4 landscape; margin: 12mm; } }`}</style>
  </div>;
}
