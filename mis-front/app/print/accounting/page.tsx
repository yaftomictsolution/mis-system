"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSelector } from "react-redux";
import { useLanguage } from "../../context/LanguageContext";
import LetterheadPrintShell from "@/components/print/LetterheadPrintShell";
import { accountingError, accountingOwner, cachedAccounting, loadAccounting, type AccountingWorkspace } from "@/modules/accounting/accounting.repo";
import type { RootState } from "@/store/store";

const metrics = [
  "cash", "bank", "receivables", "payables", "total_sales", "collections_month",
  "expenses_month", "project_costs", "profit", "municipality_payable", "net_cash_movement",
];

function AccountingPrint() {
  const params = useSearchParams();
  const { t, tr, isDari } = useLanguage();
  const text = (key: string) => t(`financeSimple.${key}`);
  const user = useSelector((state: RootState) => state.auth.user);
  const allowed = user?.roles?.includes("Admin") || user?.permissions?.includes("accounting.view");
  const today = new Date();
  const date = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const from = params.get("from") || date.slice(0, 8) + "01";
  const to = params.get("to") || date;
  const project = params.get("project_id") || "";
  const [result, setResult] = useState<{ data?: AccountingWorkspace; offline?: boolean; error?: string }>({});

  useEffect(() => {
    setResult({});
    const owner = accountingOwner();
    if (!allowed || !owner) return;
    let active = true;
    const filters = { from, to, project_id: project };
    const offline = !navigator.onLine;
    const request = offline ? cachedAccounting(filters) : loadAccounting(filters);
    request.then(data => {
      if (active && owner === accountingOwner()) setResult({ data: data ?? undefined, offline });
    }).catch(error => {
      if (active) setResult({ error: accountingError(error) });
    });
    return () => { active = false; };
  }, [allowed, user?.id, from, to, project]);

  const report = result.data?.report;
  if (!allowed || !report) {
    return <p role="status" className="p-6">{user && !allowed ? text("denied") :
      result.error ? tr(result.error) : result.offline || result.data ? text("noCache") : text("loading")}</p>;
  }

  const projectName = result.data?.projects.find(item => String(item.id) === project)?.name;
  const scope = project ? String(projectName || `${text("project")} #${project}`) : text("allProjects");
  const period = `${report.from} - ${report.to} · ${scope}`;
  const locale = isDari ? "fa-AF" : "en-US";
  const usd = new Intl.NumberFormat(locale, { style: "currency", currency: "USD" });
  const money = (value: unknown) => usd.format(Number(value ?? 0));
  const columns = [text("date"), text("journalNumber"), t("accounting.description"), text("account"), t("accounting.debit"), t("accounting.credit")];

  return <LetterheadPrintShell title={text("financialOverview")} subtitle={period} pinFooterToPage
    contentClassName="px-4 py-5 sm:px-[14mm] sm:pt-[10mm] sm:pb-[8mm]">
    <div className="space-y-5 text-xs leading-normal text-black [overflow-wrap:anywhere]">
      <header className="rounded-lg border border-black p-3">
        <h1 className="mb-1 text-base font-bold">{text("financialOverview")}</h1>
        <div className="flex flex-wrap justify-between gap-1">
          <p>{text("period")}: {period}</p>
          <p>{text("updated")}: {new Date(report.generated_at || result.data!.generated_at).toLocaleString(locale)}</p>
        </div>
        {result.offline && <p className="font-bold">{text("offline")}</p>}
      </header>
      <section>
        <h2 className="mb-2 text-base font-bold">{text("keyFigures")} (USD)</h2>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 print:grid-cols-3">
          {metrics.map((key, index) => <div key={key} className="break-inside-avoid rounded-lg border border-black/60 px-2 py-1.5">
            <dt className="text-[11px]">{index < 4 ? text(key) : t(`accounting.${key}`)}</dt>
            <dd className="text-sm font-bold">{money(report.summary[key])}</dd>
          </div>)}
        </dl>
      </section>
      <section>
        <div className="mb-2 break-after-avoid">
          <h2 className="text-base font-bold">{text("journalActivity")}</h2>
          <p>{text("journalBasis")} · {text("journalLines")}: {report.ledger.length}</p>
        </div>
        <table className="w-full table-fixed border-collapse text-start text-[11px]">
          <thead className="hidden sm:table-header-group print:table-header-group">
            <tr>{columns.map((label, index) => <th key={index} scope="col" style={{ width: ["14%", "15%", "28%", "19%", "12%", "12%"][index] }}
              className="border border-black p-1.5 text-start">{label}</th>)}</tr>
          </thead>
          <tbody>
            {report.ledger.map((line, index) => <tr key={index} className="mb-3 block break-inside-avoid sm:table-row print:table-row">
              {[line.entry_date, line.number || line.source_reference, line.description || line.source_type,
                [line.code, line.name].filter(Boolean).join(" · "), money(line.debit), money(line.credit)].map((value, col) =>
                <td key={col} className={`block border border-black p-1.5 align-top sm:table-cell print:table-cell ${col >= 4 ? "text-end tabular-nums" : ""}`}>
                  <strong className="me-2 sm:hidden print:hidden">{columns[col]}:</strong>
                  <bdi>{String(value ?? "")}</bdi>
                </td>)}
            </tr>)}
          </tbody>
        </table>
        {!report.ledger.length && <p className="py-2">{text("noTransactions")}</p>}
        <p className="mt-2 text-[10px]">{text("currencyNote")}</p>
      </section>
      <div className="grid break-inside-avoid grid-cols-3 gap-4 pt-10 text-center text-[11px] font-semibold">
        {[t("preparedBy", "Prepared By"), t("reviewedBy", "Reviewed By"), t("authorizedSignature", "Authorized Signature")].map(label =>
          <div key={label} className="border-t border-black pt-2">{label}</div>)}
      </div>
    </div>
  </LetterheadPrintShell>;
}

export default function AccountingPrintPage() {
  return <Suspense><AccountingPrint /></Suspense>;
}
