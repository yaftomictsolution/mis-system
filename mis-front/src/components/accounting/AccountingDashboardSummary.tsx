"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSelector } from "react-redux";
import { Landmark, Wallet, ArrowDownLeft, ArrowUpRight, ChevronDown, RefreshCw } from "lucide-react";
import type { RootState } from "@/store/store";
import { useLanguage } from "../../../app/context/LanguageContext";
import { cachedAccounting, loadAccounting, type AccountingReport } from "@/modules/accounting/accounting.repo";
import { today } from "./AccountingForm";

const metrics = [
  { key: "bank", icon: Landmark },
  { key: "cash", icon: Wallet },
  { key: "receivables", icon: ArrowDownLeft },
  { key: "payables", icon: ArrowUpRight },
];
const details = ["total_sales", "collections_month", "expenses_month", "project_costs", "revenue",
  "profit", "net_cash_movement", "municipality_payable", "customer_municipality_due"];

export function AccountingDashboardSummary() {
  const user = useSelector((state: RootState) => state.auth.user);
  const { t, isDari } = useLanguage();
  const allowed = Boolean(user?.roles?.includes("Admin") || user?.permissions?.includes("accounting.view"));
  const [report, setReport] = useState<AccountingReport | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    const filters = { from: `${today().slice(0, 7)}-01`, to: today() };
    async function refresh() {
      if (active) setLoading(true);
      try {
        const cached = await cachedAccounting(filters);
        if (active && cached?.report) setReport(cached.report);
        if (navigator.onLine) {
          const current = await loadAccounting(filters);
          if (active && current.report) setReport(current.report);
        }
      } catch { /* Preserve the user-scoped snapshot while disconnected. */ }
      finally { if (active) setLoading(false); }
    }
    void refresh();
    window.addEventListener("sync:complete", refresh);
    window.addEventListener("accounting:changed", refresh);
    return () => { active = false; window.removeEventListener("sync:complete", refresh); window.removeEventListener("accounting:changed", refresh); };
  }, [allowed, user?.id]);
  if (!allowed) return null;
  const text = (key: string) => t(`dashboardDesign.${key}`);
  const headingLinks = <Link href="/accounting" className="dash-text-link">{text("viewAccounting")}<ArrowUpRight size={13} /></Link>;
  if (!report) return <section className="dash-panel p-6" data-no-auto-translate="true" aria-busy={loading}>
    <div className="dash-section-heading flex-wrap"><h2>{text("financialSnapshot")}</h2>{headingLinks}</div>
    <p className="text-xs leading-6" role="status" style={{ color: "var(--text-muted)" }}>{text(loading ? "loadingLedger" : "ledgerUnavailable")}</p>
    {!loading && <button type="button" className="dash-button mt-4" onClick={() => window.dispatchEvent(new Event("accounting:changed"))}><RefreshCw size={13} />{text("refresh")}</button>}
  </section>;
  const money = (key: string) => new Intl.NumberFormat(isDari ? "fa-AF" : "en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(Number(report.summary[key] || 0));
  return <section data-testid="dashboard-finance" data-no-auto-translate="true">
    <div className="dash-section-heading flex-wrap"><h2>{text("financialSnapshot")}</h2>{headingLinks}</div>
    <div className="dash-finance-grid">{metrics.map(({ key, icon: Icon }, index) => <Link key={key} href="/accounting" className={`dash-money-card ${index === 0 ? "is-featured" : ""}`}>
      <div className="dash-money-top"><span>{t(`accounting.${key}`)}</span><Icon size={17} strokeWidth={1.5} /></div>
      <p className="dash-money-value">{money(key)}</p>
      <div className="dash-money-bottom"><span>{text("ledgerNote")}</span><ArrowUpRight size={13} /></div>
    </Link>)}</div>
    <div className="dash-finance-meta">
      <button type="button" className="dash-finance-disclosure" aria-expanded={expanded}
        aria-controls="dashboard-finance-details" onClick={() => setExpanded(value => !value)}>
        {text(expanded ? "lessFinance" : "moreFinance")}<ChevronDown size={14} className={expanded ? "rotate-180" : ""} />
      </button>
      <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{report.from} / {report.to}</span>
    </div>
    {expanded && <div id="dashboard-finance-details" className="dash-finance-details">
      {details.map(key => <Link key={key} href="/accounting" className="dash-finance-detail">
        <span>{t(`accounting.${key}`)}</span><strong>{money(key)}</strong>
      </Link>)}
    </div>}
    {Number(report.summary.uncosted_sales) > 0 && <p className="mt-3 border-s-2 border-amber-500/50 ps-3 text-[10px] leading-5" style={{ color: "var(--brass)" }}>{t("accounting.uncostedWarning")}</p>}
  </section>;
}
