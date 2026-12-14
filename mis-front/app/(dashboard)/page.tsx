"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { useSelector } from "react-redux";
import { useEffect } from "react";
import { Building2, FolderKanban, TrendingUp, ClipboardCheck, AlertTriangle, Landmark, Plus, Users, Zap, RefreshCw, CalendarDays } from "lucide-react";
import { StatCard } from "@/components/dashboard/StatCard";
import { AccountingDashboardSummary } from "@/components/accounting/AccountingDashboardSummary";
import { ApartmentStatusChart } from "@/components/dashboard/ApartmentStatusChart";
import { SalesChart } from "@/components/dashboard/SalesChart";
import { RecentSalesTable } from "@/components/dashboard/RecentSalesTable";
import { ApprovalsList } from "@/components/dashboard/ApprovalsList";
import { ProjectProgress } from "@/components/dashboard/ProjectProgress";
import { useDashboardData, type DashboardApprovalQueue } from "@/components/dashboard/useDashboardData";
import { translateUiText } from "@/lib/uiTranslations";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import { useLanguage } from "../context/LanguageContext";

const activityColors: Record<string, string> = { sale: "#bc9c5b", milestone: "#79a883", payment: "#509a91", document: "#7a9eaf", alert: "#c97160" };
const assetQueueIconMap = { asset_waiting_approval: ClipboardCheck, asset_ready_allocate: FolderKanban, asset_allocated: Zap } as const;
function formatCurrencyShort(amount: number): string {
  const absolute = Math.abs(amount);
  if (absolute >= 1_000_000_000) return `USD ${(amount / 1_000_000_000).toFixed(1)}B`;
  if (absolute >= 1_000_000) return `USD ${(amount / 1_000_000).toFixed(1)}M`;
  if (absolute >= 1_000) return `USD ${(amount / 1_000).toFixed(0)}K`;
  return `USD ${Math.round(amount).toLocaleString()}`;
}
function buildTrend(current: number, previous: number): { value: string; isPositive: boolean } | undefined {
  if (previous <= 0) return undefined;
  const delta = ((current - previous) / previous) * 100;
  return { value: `${Math.abs(delta).toFixed(Math.abs(delta) >= 10 ? 0 : 1)}%`, isPositive: delta >= 0 };
}
function toDisplayName(user: RootState["auth"]["user"]): string {
  const name = String(user?.full_name || user?.email?.split("@")[0] || "User").trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}
function getPreferredQueueKey(user: RootState["auth"]["user"], queues: DashboardApprovalQueue[]): DashboardApprovalQueue["key"] | null {
  const roles = user?.roles ?? [];
  if (hasAnyRole(roles, "Admin") && queues.some(queue => queue.key === "admin")) return "admin";
  if (hasAnyRole(roles, "Storekeeper") && queues.some(queue => queue.key === "storekeeper")) return "storekeeper";
  if (hasAnyRole(roles, "Accountant") && queues.some(queue => queue.key === "finance")) return "finance";
  return queues[0]?.key ?? null;
}

export default function DashboardHome() {
  const dashboard = useDashboardData();
  const user = useSelector((state: RootState) => state.auth.user);
  const canCreateSale = Boolean(user && (user.permissions?.includes("sales.create") || hasAnyRole(user.roles ?? [], "Admin")));
  const { language, isDari, t } = useLanguage();
  const text = (key: string) => t(`dashboardDesign.${key}`);
  const tr = (value: string) => translateUiText(value, isDari);
  const date = new Intl.DateTimeFormat(language === "dari" ? "fa-AF" : "en-US", { weekday: "short", year: "numeric", month: "short", day: "numeric", timeZone: "Asia/Kabul" }).format(new Date());
  const cashflowTrend = buildTrend(dashboard.summary.currentMonthNetCashflow, dashboard.summary.previousMonthNetCashflow);
  const preferredQueueKey = getPreferredQueueKey(user, dashboard.approvalQueues);
  const primaryQueue = dashboard.approvalQueues.find(queue => queue.key === preferredQueueKey) ?? dashboard.approvalQueues[0];
  const workflowCount = primaryQueue?.count ?? dashboard.summary.pendingApprovals;
  const workflowSubtitle = tr(primaryQueue?.helperText || (workflowCount ? "Items are waiting for your next action." : "No workflow items are waiting."));
  const workflowHref = primaryQueue?.items[0]?.href || (primaryQueue?.key === "finance" ? "/purchase-requests" : primaryQueue?.key === "storekeeper" ? "/inventory-requests" : "/apartment-sales");
  useEffect(() => {
    const pathname = window.location.pathname;
    const financialMatch = pathname.match(/^\/apartment-sales\/([^/]+)\/financial\/?$/);
    if (financialMatch?.[1]) { window.location.replace(`/apartment-sale-financial?uuid=${encodeURIComponent(decodeURIComponent(financialMatch[1]))}`); return; }
    const printMatch = pathname.match(/^\/print\/apartment-sales\/([^/]+)\/(bill|sale|deed)\/?$/);
    if (printMatch?.[1]) {
      const target = printMatch[2] === "deed" ? "/print/apartment-sale-deed" : "/print/apartment-sale-bill";
      window.location.replace(`${target}?uuid=${encodeURIComponent(decodeURIComponent(printMatch[1]))}`);
    }
  }, []);
  return <div className="dashboard-home" data-no-auto-translate="true" data-testid="dashboard-home" aria-busy={dashboard.loading}>
    <motion.section className="dash-intro" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .4 }}>
      <div><span className="dash-eyebrow">{text("overview")}</span><h1>{text("welcome")}, {toDisplayName(user)}</h1><p>{text("intro")}</p></div>
      <div className="dash-intro-actions"><div className="dash-date"><CalendarDays size={13} className="shrink-0" />{date}</div><div className="flex gap-2"><button type="button" disabled={dashboard.loading} onClick={() => { void dashboard.refresh(); }} className="dash-button"><RefreshCw size={13} className={dashboard.loading ? "animate-spin" : ""} />{text(dashboard.loading ? "refreshing" : "refresh")}</button>{canCreateSale && <Link href="/apartment-sales" className="dash-button dash-button-primary"><Plus size={14} />{text("newSale")}</Link>}</div></div>
    </motion.section>
    <AccountingDashboardSummary />
    <div className="dash-charts"><SalesChart data={dashboard.salesChartData} /><ApartmentStatusChart data={dashboard.apartmentStatusData} /></div>
    <section><div className="dash-section-heading"><div><h2>{text("properties")}</h2><p>{text("propertiesNote")}</p></div><Building2 size={18} style={{ color: "var(--text-muted)" }} /></div><div className="dash-stat-grid">
      <StatCard title={tr("Total Apartments")} value={dashboard.summary.totalApartments} subtitle={tr(`${dashboard.summary.availableApartments} Available - ${dashboard.summary.soldApartments} Sold`)} icon={Building2} color="blue" to="/apartments" />
      <StatCard title={tr("Total Customers")} value={dashboard.summary.totalCustomers} subtitle={tr(`${dashboard.recentSales.length} recent sales linked`)} icon={Users} color="amber" delay={.05} to="/customers" />
      <StatCard title={tr("Income vs Outcome")} value={formatCurrencyShort(dashboard.summary.netCashflow)} subtitle={tr(`Income ${formatCurrencyShort(dashboard.summary.totalRevenue)} - Expense ${formatCurrencyShort(dashboard.summary.totalExpenses)}`)} icon={TrendingUp} color="emerald" trend={cashflowTrend} delay={.1} to="/expenses" />
      <StatCard title={primaryQueue ? `${tr(primaryQueue.label)} ${tr("Queue")}` : tr("Pending Approvals")} value={workflowCount} subtitle={workflowSubtitle} icon={ClipboardCheck} color="orange" delay={.15} to={workflowHref} />
    </div></section>
    <section><div className="dash-section-heading"><h2>{text("attention")}</h2></div><div className="dash-signals">
      <StatCard title={tr("Overdue Installments")} value={dashboard.summary.overdueInstallments} subtitle={isDari ? `مجموع مبلغ: ${formatCurrencyShort(dashboard.summary.overdueAmount)}` : `Total value: ${formatCurrencyShort(dashboard.summary.overdueAmount)}`} icon={AlertTriangle} color="red" to="/installments" />
      <StatCard title={tr("Municipality Pending")} value={formatCurrencyShort(dashboard.summary.municipalityPending)} subtitle={tr(`${dashboard.summary.municipalityPendingCount} records awaiting settlement`)} icon={Landmark} color="amber" to="/apartment-sales" />
      <StatCard title={tr("Active Rentals")} value={dashboard.summary.activeRentals} subtitle={tr(`${dashboard.summary.rentalsDueSoon} payments due within 7 days`)} icon={FolderKanban} color="slate" to="/rentals" />
    </div></section>
    {dashboard.assetRequestQueueCards.length > 0 && <section><div className="dash-section-heading"><div><h2>{tr("Asset Request Queue")}</h2><p>{tr("Dedicated approval and allocation shortcuts for asset workflow only.")}</p></div></div><div className="grid gap-4 md:grid-cols-3">{dashboard.assetRequestQueueCards.map(card => <StatCard key={card.id} title={card.label} value={card.count} subtitle={card.helperText} icon={assetQueueIconMap[card.id]} color={card.color} to={card.href} />)}</div></section>}
    <div className="dash-record-grid"><RecentSalesTable sales={dashboard.recentSales} /><ApprovalsList approvals={dashboard.approvals} approvalQueues={dashboard.approvalQueues} preferredQueueKey={preferredQueueKey} /></div>
    <div className="dash-record-grid">
      <section className="dash-panel"><div className="dash-panel-head"><div><h3>{text("activity")}</h3><p>{text("activityNote")}</p></div><Zap size={16} style={{ color: "var(--brass)" }} /></div><div className="dash-panel-body"><div className="dash-timeline">{dashboard.activities.length ? dashboard.activities.map(activity => <div key={activity.id} className="dash-timeline-item"><span className="dash-timeline-dot" style={{ background: activityColors[activity.type] }} /><p>{tr(activity.text)}</p><small>{activity.user} / {activity.time}</small></div>) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>{tr("No recent activity available yet.")}</p>}</div></div></section>
      <ProjectProgress title={tr("Rental Portfolio")} items={dashboard.progressItems} viewAllHref="/rentals" />
    </div>
    <section className="dash-panel grid grid-cols-2 gap-5 p-5 md:grid-cols-4">{dashboard.metrics.map(metric => <div key={metric.label} className="min-w-0"><div className="mb-3 flex items-center justify-between gap-3"><span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{tr(metric.label)}</span><strong className="text-lg" style={{ color: "var(--accent)" }}>{metric.value}</strong></div><div className="h-1 overflow-hidden rounded-full" style={{ background: "var(--bg-elevated)" }}><div className="h-full rounded-full" style={{ width: metric.width, background: "var(--accent)" }} /></div></div>)}</section>
  </div>;
}
