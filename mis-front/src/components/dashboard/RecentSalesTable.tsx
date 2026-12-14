"use client";

import { ArrowUpRight, FileText } from "lucide-react";
import Link from "next/link";
import type { DashboardRecentSale } from "./useDashboardData";
import { useLanguage } from "../../../app/context/LanguageContext";

export function RecentSalesTable({ sales }: { sales: DashboardRecentSale[] }) {
  const { t, tr } = useLanguage();
  const text = (key: string) => t(`dashboardDesign.${key}`);
  return <section className="dash-panel" data-no-auto-translate="true">
    <div className="dash-panel-head"><div><h3>{text("recentSales")}</h3><p>{text("recentSalesNote")}</p></div><Link href="/apartment-sales" className="dash-text-link">{text("viewAll")}<ArrowUpRight size={13} /></Link></div>
    <div className="dash-sales-list">{sales.length ? sales.map(sale => <article key={sale.id} className="dash-sale-row">
      <div className="dash-sale-person"><div className="dash-sale-avatar" aria-hidden="true">{sale.customer.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase()}</div><div className="min-w-0"><Link href={sale.href} className="dash-sale-name hover:underline">{sale.customer}</Link><p className="dash-sale-detail">{sale.apartment} / {sale.date}</p></div></div>
      <div><p className="dash-sale-amount">{sale.amount}</p><p className="dash-sale-status" style={{ color: sale.status === "Cancelled" ? "#c97160" : sale.status === "Pending" ? "var(--brass)" : undefined }}><i className="dash-legend-dot" style={{ background: "currentColor", width: 5, height: 5 }} />{tr(sale.status)}</p></div>
    </article>) : <div className="dash-empty"><FileText /><p>{text("noRecentSales")}</p></div>}</div>
  </section>;
}
