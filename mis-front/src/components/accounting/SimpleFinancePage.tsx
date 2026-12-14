"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, BriefcaseBusiness, Check, CircleDollarSign, FileChartColumn, Landmark, RefreshCw, Wallet } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useSelector } from "react-redux";
import { FormField } from "@/components/ui/FormField";
import { PageHeader } from "@/components/ui/PageHeader";
import { TaxCenter } from "./TaxCenter";
import { accountingAction, accountingDrafts, accountingError, cachedAccounting, downloadAccountingEvidence, loadAccounting, syncAccountingDrafts, type AccountingFilter, type AccountingRow, type AccountingWorkspace } from "@/modules/accounting/accounting.repo";
import { useLanguage } from "../../../app/context/LanguageContext";
import type { RootState } from "@/store/store";

type Section = "overview" | "transactions" | "approvals" | "reports" | "taxes";
type Period = "month" | "lastMonth" | "year";

const panel = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-[#12121a] dark:text-slate-200 dark:hover:bg-slate-800";

function dateString(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function periodRange(period: Period): Pick<AccountingFilter, "from" | "to"> {
  const now = new Date();
  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  if (period === "lastMonth") {
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: dateString(first), to: dateString(last) };
  }
  return {
    from: dateString(period === "year" ? new Date(now.getFullYear(), 0, 1) : firstOfMonth),
    to: dateString(now),
  };
}

export default function SimpleFinancePage() {
  const searchParams = useSearchParams();
  const { t, isDari, dir, tr } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const text = (key: string) => t(`financeSimple.${key}`, key);
  const can = (permission: string) => Boolean(user?.roles?.includes("Admin") || user?.permissions?.includes(permission));
  const canAny = (permissions: string[]) => permissions.some(can);
  const allowed = can("accounting.view");
  const [section, setSection] = useState<Section>(searchParams.get("tab") === "operations" || searchParams.has("expense") || searchParams.has("request") ? "approvals" : "overview");
  const [period, setPeriod] = useState<Period>("month");
  const [projectId, setProjectId] = useState("");
  const [workspace, setWorkspace] = useState<AccountingWorkspace | null>(null);
  const [draftCount, setDraftCount] = useState(0);
  const [online, setOnline] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (searchParams.get("tab") === "operations" || searchParams.has("expense") || searchParams.has("request")) setSection("approvals");
  }, [searchParams]);

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      setRevision(value => value + 1);
    };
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
    const range = periodRange(period);
    const filters: AccountingFilter = { ...range, project_id: projectId };

    async function refresh() {
      setLoading(true);
      setError("");
      try {
        const [snapshot, drafts] = await Promise.all([cachedAccounting(filters), accountingDrafts()]);
        if (!active) return;
        setWorkspace(snapshot);
        setDraftCount(drafts.length);
        if (navigator.onLine) {
          const fresh = await loadAccounting(filters);
          if (active) setWorkspace(fresh);
        }
      } catch (reason) {
        if (active && navigator.onLine) setError(accountingError(reason));
      } finally {
        if (active) setLoading(false);
      }
    }

    void refresh();
    return () => { active = false; };
  }, [allowed, user?.id, period, projectId, revision]);

  const money = (value: unknown, currency = "USD") => new Intl.NumberFormat(isDari ? "fa-AF" : "en-US", {
    style: "currency",
    currency: currency || "USD",
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
  const dateLabel = (value: unknown) => {
    if (!value) return "-";
    const parsed = new Date(String(value));
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleDateString(isDari ? "fa-AF" : "en-US");
  };
  const report = workspace?.report;
  const printQuery = new URLSearchParams(periodRange(period));
  if (projectId) printQuery.set("project_id", projectId);
  const summary = report?.summary || {};
  const accounts = workspace?.accounts || [];
  const transactions = [...(workspace?.cash_transactions || [])]
    .filter(row => {
      const range = periodRange(period);
      const date = String(row.transaction_date || "").slice(0, 10);
      return date >= range.from && date <= range.to;
    })
    .sort((a, b) => String(b.transaction_date || "").localeCompare(String(a.transaction_date || "")))
    .slice(0, 20);
  const expenseIds = new Set((workspace?.expense_requests || []).map(row => Number(row.id)));
  const requests = [
    ...(workspace?.expense_requests || []),
    ...(workspace?.operations || []).filter(row => row.kind !== "expense_payment" || !expenseIds.has(Number((row.payload as AccountingRow | undefined)?.expense_id))),
  ].filter(row => ["draft", "approved", "pending"].includes(String(row.status)));

  async function refreshNow() {
    setBusy(true);
    setError("");
    try {
      if (navigator.onLine) await syncAccountingDrafts();
      setRevision(value => value + 1);
    } catch (reason) {
      setError(accountingError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function review(row: AccountingRow, decision: "approve" | "reject") {
    if (!online || busy || !row.uuid) return;
    const isExpense = row.source_module === "expenses";
    if (decision === "approve" && !window.confirm(text("confirmApprove"))) return;
    let payload: Record<string, unknown> = {};
    if (decision === "reject" && isExpense) {
      const reason = window.prompt(text("rejectReason"));
      if (reason === null) return;
      payload = { review_token: row.review_token, reason };
    } else if (isExpense) {
      payload = { review_token: row.review_token };
    }
    setBusy(true);
    setError("");
    try {
      const path = isExpense
        ? `expense-requests/${row.uuid}/${decision}`
        : `operations/${row.uuid}/${decision === "approve" ? "approve-and-process" : "reject"}`;
      await accountingAction(path, payload);
      setRevision(value => value + 1);
    } catch (reason) {
      setError(accountingError(reason));
    } finally {
      setBusy(false);
    }
  }

  const sections: { key: Section; label: string }[] = [
    { key: "overview", label: text("overview") },
    { key: "transactions", label: text("transactions") },
    { key: "approvals", label: `${text("approvals")}${requests.length ? ` (${requests.length})` : ""}` },
    { key: "reports", label: text("reports") },
    ...(canAny(["accounting.view", "accounting.manage", "accounting.post"]) ? [{ key: "taxes" as const, label: t("accounting.taxes", "Taxes") }] : []),
  ];
  const cardMetrics = [
    { key: "cash", icon: Wallet },
    { key: "bank", icon: Landmark },
    { key: "receivables", icon: ArrowDownLeft },
    { key: "payables", icon: ArrowUpRight },
    { key: "collections_month", icon: CircleDollarSign },
    { key: "expenses_month", icon: BriefcaseBusiness },
  ];
  const renderTransaction = (row: AccountingRow) => {
    const account = accounts.find(item => Number(item.id) === Number(row.account_id));
    const incoming = row.direction === "in";
    return <article key={String(row.id)} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 py-3 last:border-0 dark:border-slate-800">
      <div className="flex min-w-0 items-center gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${incoming ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"}`}>{incoming ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}</span>
        <div className="min-w-0"><p className="truncate font-medium">{tr(String(row.description || text(incoming ? "received" : "paid")))}</p><p className="text-xs text-slate-500">{dateLabel(row.transaction_date)} · {tr(String(account?.name || text("account")))}</p></div>
      </div>
      <strong className={incoming ? "text-emerald-700 dark:text-emerald-300" : "text-slate-800 dark:text-slate-200"}>{incoming ? "+" : "-"}{money(row.amount, String(account?.currency || "USD"))}</strong>
    </article>;
  };

  if (!user) return <div className="p-6 text-slate-500">{text("loading")}</div>;
  if (!allowed) return <div className="p-6 text-slate-500">{text("denied")}</div>;

  return <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8" dir={dir}>
    <PageHeader title={text("title")} subtitle={text("subtitle")}>
      <button type="button" className={button} disabled={busy || loading} onClick={() => { void refreshNow(); }}>
        <RefreshCw size={16} className={busy ? "animate-spin" : ""} />{text("refresh")}
      </button>
      <a className={button} href={`/print/accounting?${printQuery.toString()}`} target="_blank" rel="noopener noreferrer">
        <FileChartColumn size={16} />{text("print")}
      </a>
    </PageHeader>

    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500 dark:text-slate-400">
      <span className={online ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-300"}>
        {text(online ? "online" : "offline")}
        {workspace?.generated_at ? ` · ${text("updated")}: ${new Date(workspace.generated_at).toLocaleString(isDari ? "fa-AF" : "en-US")}` : ""}
      </span>
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <FormField type="select" label={text("period")} value={period} options={[
          { value: "month", label: text("thisMonth") },
          { value: "lastMonth", label: text("lastMonth") },
          { value: "year", label: text("thisYear") },
        ]} onChange={value => setPeriod(String(value) as Period)} />
        {Boolean(workspace?.projects.length) && <FormField type="select" label={text("project")} value={projectId} options={[
          { value: "", label: text("allProjects") },
          ...(workspace?.projects || []).map(project => ({ value: String(project.id), label: String(project.name) })),
        ]} onChange={value => setProjectId(String(value))} />}
      </div>
    </div>

    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{isDari ? text("error") : error}</p>}
    {draftCount > 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-200">
      <span>{text("draftsWaiting")}: {draftCount}</span>
      <button type="button" className={button} disabled={!online || busy} onClick={() => { void refreshNow(); }}>{busy ? text("syncing") : text("retrySync")}</button>
    </div>}

    <nav className="flex flex-wrap gap-2 print:hidden" aria-label={text("title")}>
      {sections.map(item => <button key={item.key} type="button" aria-current={section === item.key ? "page" : undefined}
        className={section === item.key ? "rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white" : button}
        onClick={() => setSection(item.key)}>{item.label}</button>)}
    </nav>

    {loading && !workspace ? <div className={panel} role="status">{text("loading")}</div> : !workspace ? <div className={panel} role="status">{text("noCache")}</div> : <>
      {section === "overview" && <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cardMetrics.map(({ key, icon: Icon }) => <article key={key} className={panel}>
            <div className="flex items-center justify-between gap-3 text-sm text-slate-500 dark:text-slate-400"><span>{text(key === "collections_month" ? "collections" : key === "expenses_month" ? "expenses" : key)}</span><Icon size={18} /></div>
            <p className="mt-3 text-2xl font-semibold text-slate-900 dark:text-white">{money(summary[key])}</p>
          </article>)}
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <section className={panel}>
            <h2 className="text-lg font-semibold">{text("moneyIn")}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{text("moneyInHelp")}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              {canAny(["installments.pay", "installments.view"]) && <Link className={button} href="/installments">{text("installments")}<ArrowRight size={15} /></Link>}
              {canAny(["rental_payments.process", "rental_payments.view"]) && <Link className={button} href="/rental-payments">{text("rentalPayments")}<ArrowRight size={15} /></Link>}
            </div>
          </section>
          <section className={panel}>
            <h2 className="text-lg font-semibold">{text("moneyOut")}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{text("moneyOutHelp")}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              {canAny(["accounts.create", "accounts.update", "accounting.manage", "accounting.view"]) && <Link className={button} href="/expenses">{text("expenseModule")}<ArrowRight size={15} /></Link>}
              {canAny(["purchase_orders.create", "purchase_orders.approve", "supplier_invoices.manage", "supplier_invoices.approve", "supplier_invoices.pay"]) && <Link className={button} href="/purchase-requests?queue=finance-payment">{text("purchaseRequests")}<ArrowRight size={15} /></Link>}
              {!canAny(["purchase_orders.create", "purchase_orders.approve", "supplier_invoices.manage", "supplier_invoices.approve", "supplier_invoices.pay"]) && canAny(["purchase_requests.create", "purchase_requests.view", "purchase_requests.finance"]) && <Link className={button} href="/purchase-requests">{text("purchases")}<ArrowRight size={15} /></Link>}
              {canAny(["contracts.manage", "project_contracts.pay", "payments.approve"]) && <Link className={button} href="/project-contracts">{text("contractorPayments")}<ArrowRight size={15} /></Link>}
              {canAny(["payroll.pay", "payroll.view"]) && <Link className={button} href="/payroll">{text("salaryPayments")}<ArrowRight size={15} /></Link>}
            </div>
          </section>
        </div>

        {canAny(["accounts.view", "accounts.create", "accounts.update"]) && <Link href="/accounts" className={`${panel} flex items-center justify-between gap-3 transition hover:border-blue-400`}>
          <span className="flex items-center gap-3"><Landmark size={20} /><span className="font-medium">{text("manageAccounts")}</span></span><ArrowRight size={16} />
        </Link>}

        <section className={`${panel} space-y-2`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{text("recentTransactions")}</h2>
            <button type="button" className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400" onClick={() => setSection("transactions")}>{text("viewTransactions")}</button>
          </div>
          {transactions.length ? transactions.slice(0, 5).map(renderTransaction) : <p className="py-5 text-center text-sm text-slate-500">{text("noTransactions")}</p>}
        </section>
      </div>}

      {section === "transactions" && <section className={`${panel} space-y-3`}>
        <h2 className="text-lg font-semibold">{text("recentTransactions")}</h2>
        {transactions.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">{text("noTransactions")}</p> : transactions.map(renderTransaction)}
      </section>}

      {section === "approvals" && <section className={`${panel} space-y-3`}>
        <h2 className="text-lg font-semibold">{text("pendingApprovals")}</h2>
        {!online && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">{text("offline")}</p>}
        {requests.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">{text("noApprovals")}</p> : requests.map(row => {
          const isExpense = row.source_module === "expenses";
          const isCreator = Number(row.created_by) === Number(user.id);
          const payload = row.payload as AccountingRow | undefined;
          const details = payload?.expense_details as AccountingRow | undefined;
          const amount = row.request_amount ?? details?.amount ?? payload?.amount_usd;
          const currency = String(details?.currency || "USD");
          const canReview = can("accounting.post") && !isCreator && ["draft", "approved", "pending"].includes(String(row.status));
          const sourceHref = isExpense ? "/expenses"
            : row.source_module === "purchase_requests" ? "/purchase-requests"
              : row.source_module === "project_contracts" ? "/project-contracts"
                : ["apartment_sales", "sales"].includes(String(row.source_module)) ? "/apartment-sales"
                  : row.source_module === "rental_payments" ? "/rental-payments"
                    : row.source_module === "salary_payments" ? "/payroll"
                      : "";
          const requestedUuid = searchParams.get("expense") || searchParams.get("request");
          const evidenceIds = [
            ...(Array.isArray(row.evidence_uuids) ? row.evidence_uuids.map(String) : []),
            ...(row.evidence_uuid ? [String(row.evidence_uuid)] : []),
          ].filter((uuid, index, all) => Boolean(uuid) && all.indexOf(uuid) === index);
          return <article key={String(row.uuid || row.id)} className={`rounded-xl border p-4 dark:border-slate-700 ${String(row.uuid) === requestedUuid ? "border-blue-500 bg-blue-50/60 dark:bg-blue-950/20" : "border-slate-200"}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold">{tr(String(row.reference || row.expense_number || row.kind || text("waiting")))}</p>
                <p className="mt-1 text-sm text-slate-500">{tr(String(row.requester_name || row.created_by || ""))} · {dateLabel(row.entry_date || row.expense_date)}</p>
              </div>
              <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">{text("waiting")}</span>
            </div>
            {amount !== undefined && <p className="mt-3 text-lg font-semibold">{money(amount, currency)}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {sourceHref && <Link className={button} href={sourceHref}>{text("openSource")}<ArrowRight size={14} /></Link>}
              {evidenceIds.map((uuid, index) => <button key={uuid} type="button" className={button} onClick={() => { void downloadAccountingEvidence(uuid).catch(reason => setError(accountingError(reason))); }}>{text("supportingDocument")}{evidenceIds.length > 1 ? ` ${index + 1}` : ""}</button>)}
              {canReview && <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50" disabled={!online || busy} onClick={() => { void review(row, "approve"); }}><Check size={15} />{text("approveProcess")}</button>}
              {canReview && row.status === "draft" && <button type="button" className={button} disabled={!online || busy} onClick={() => { void review(row, "reject"); }}>{text("reject")}</button>}
            </div>
          </article>;
        })}
      </section>}

      {section === "reports" && <section className="space-y-4">
        <p className="text-sm text-slate-500 dark:text-slate-400">{text("reportsHelp")}</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[
            { href: "/reports/accounts", label: "accountReport", icon: Landmark },
            { href: "/reports/sales", label: "salesReport", icon: CircleDollarSign },
            { href: "/reports/projects", label: "projectReport", icon: BriefcaseBusiness },
          ].map(item => <Link key={item.href} href={item.href} className={`${panel} flex items-center justify-between gap-3 transition hover:border-blue-400`}>
            <span className="flex items-center gap-3"><item.icon size={19} /><span className="font-medium">{text(item.label)}</span></span><ArrowRight size={16} />
          </Link>)}
        </div>
      </section>}

      {section === "taxes" && <TaxCenter
        from={periodRange(period).from}
        to={periodRange(period).to}
        projectId={projectId}
        accounts={accounts}
        online={online}
        canManage={can("accounting.manage")}
        canPost={can("accounting.post")}
        onChanged={() => setRevision(value => value + 1)}
      />}
    </>}
  </div>;
}
