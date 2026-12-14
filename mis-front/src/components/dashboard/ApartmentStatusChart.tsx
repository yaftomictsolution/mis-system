"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { useSelector } from "react-redux";
import type { RootState } from "@/store/store";
import type { DashboardStatusPoint } from "./useDashboardData";
import { useLanguage } from "../../../app/context/LanguageContext";

const colors: Record<string, string> = { Available: "var(--portfolio-available)", Sold: "var(--portfolio-sold)", Rented: "var(--portfolio-rented)", Reserved: "var(--portfolio-reserved)", "Company Use": "var(--portfolio-company)" };

export function ApartmentStatusChart({ data }: { data: DashboardStatusPoint[] }) {
  const { t, tr, isDari } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const canView = user?.roles?.includes("Admin") || user?.permissions.includes("apartments.view");
  const text = (key: string) => t(`dashboardDesign.${key}`);
  const total = data.reduce((sum, row) => sum + row.value, 0);
  const number = new Intl.NumberFormat(isDari ? "fa-AF" : "en-US");
  return <section className="dash-panel flex flex-col" data-testid="dashboard-portfolio-chart" data-no-auto-translate="true" aria-label={text("portfolio")}>
    <div className="dash-panel-head"><div><h3>{text("portfolio")}</h3><p>{text("portfolioNote")}</p></div></div>
    <div className="dash-donut" dir="ltr">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart><Pie data={total > 0 ? data : [{ name: text("noUnits"), value: 1 }]} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={64} outerRadius={85} paddingAngle={data.length > 1 ? 4 : 0} stroke="none" cornerRadius={5} isAnimationActive={false}>
          {total > 0 ? data.map(row => <Cell key={row.name} fill={colors[row.name] || "#7a9eaf"} />) : <Cell fill="var(--border-subtle)" />}
        </Pie>{total > 0 && <Tooltip formatter={(value, name) => [number.format(Number(value)), tr(String(name))]} contentStyle={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: 10, fontSize: 12 }} itemStyle={{ color: "var(--text-primary)" }} />}</PieChart>
      </ResponsiveContainer>
      <div className="dash-donut-center"><strong>{number.format(total)}</strong><span>{text("totalUnits")}</span></div>
    </div>
    <div className="dash-portfolio-legend">{data.map(row => <div key={row.name}><i className="dash-legend-dot" style={{ background: colors[row.name] || "#7a9eaf" }} /><span>{tr(row.name)}</span><strong>{number.format(row.value)}</strong></div>)}{total === 0 && <p className="col-span-2 text-center text-xs" style={{ color: "var(--text-muted)" }}>{text("noUnits")}</p>}</div>
    {canView && <div className="mt-auto px-6 pb-5"><Link href="/apartments" className="dash-text-link">{text("viewApartments")}<ArrowUpRight size={13} /></Link></div>}
  </section>;
}
