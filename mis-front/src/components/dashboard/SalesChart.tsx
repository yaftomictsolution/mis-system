"use client";

import { useId, useState } from "react";
import { ChartNoAxesCombined, ChartColumn } from "lucide-react";
import { ComposedChart, Area, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { useTheme } from "../../../app/context/ThemeContext";
import { useLanguage } from "../../../app/context/LanguageContext";
import type { DashboardSalesPoint } from "./useDashboardData";

export function SalesChart({ data }: { data: DashboardSalesPoint[] }) {
  const { theme } = useTheme();
  const { t, tr, isDari } = useLanguage();
  const text = (key: string) => t(`dashboardDesign.${key}`);
  const [months, setMonths] = useState(6);
  const [view, setView] = useState<"area" | "bar">("area");
  const gradient = "sales-area-" + useId().replace(/:/g, "");
  const rows = data.slice(-months);
  const total = rows.reduce((sum, row) => sum + row.sales, 0);
  const locale = isDari ? "fa-AF" : "en-US";
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const compact = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 0 });
  const color = "var(--chart-sales)";
  return <section className="dash-panel" data-testid="dashboard-sales-chart" data-no-auto-translate="true" aria-label={text("salesPerformance")}>
    <div className="dash-panel-head"><div><h3>{text("salesPerformance")}</h3><p>{text("salesSubtitle")}</p></div><div className="dash-chart-switch" aria-label={text("salesPerformance")}>
      <button type="button" aria-label={text("areaChart")} title={text("areaChart")} aria-pressed={view === "area"} onClick={() => setView("area")}><ChartNoAxesCombined size={15} /></button>
      <button type="button" aria-label={text("barChart")} title={text("barChart")} aria-pressed={view === "bar"} onClick={() => setView("bar")}><ChartColumn size={15} /></button>
    </div></div>
    <div className="dash-chart-summary"><strong>{money.format(total)}</strong><span>{text("monthsTotal")}</span></div>
    <div className="dash-chart-canvas" dir="ltr">
      {rows.length > 0 ? <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart data={rows} margin={{ top: 15, right: 25, left: -3, bottom: 6 }} accessibilityLayer>
          <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={theme === "dark" ? .26 : .18} /><stop offset="100%" stopColor={color} stopOpacity={.015} /></linearGradient></defs>
          <CartesianGrid strokeDasharray="3 5" vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: "var(--chart-axis)", fontSize: 10 }} tickMargin={10} tickFormatter={value => tr(String(value))} />
          <YAxis width={55} axisLine={false} tickLine={false} tick={{ fill: "var(--chart-axis)", fontSize: 9 }} tickFormatter={value => compact.format(Number(value))} />
          <Tooltip cursor={{ stroke: color, strokeDasharray: "4 4", strokeOpacity: .4 }} contentStyle={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: 12, color: "var(--text-primary)", fontSize: 12, boxShadow: "0 12px 30px #00000012" }} labelFormatter={value => tr(String(value))} formatter={value => [money.format(Number(value ?? 0)), text("revenue")]} labelStyle={{ color: "var(--text-muted)", fontSize: 10 }} itemStyle={{ color }} />
          {view === "area" ? <Area type="monotone" dataKey="sales" name={text("revenue")} stroke={color} strokeWidth={2.7} fill={`url(#${gradient})`} dot={false} activeDot={{ r: 5, strokeWidth: 3, stroke: "var(--bg-surface)" }} isAnimationActive={false} /> : <Bar dataKey="sales" name={text("revenue")} fill={color} maxBarSize={32} radius={[6, 6, 0, 0]} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer> : <div className="dash-empty">{text("noSales")}</div>}
    </div>
    <div className="dash-chart-footer"><span className="flex items-center gap-2"><i className="dash-legend-dot" style={{ background: color }} />{total === 0 ? text("noSales") : text("revenue")}</span><div className="dash-chart-switch">{[3, 6].map(count => <button key={count} type="button" aria-pressed={months === count} onClick={() => setMonths(count)}>{text(count === 3 ? "threeMonths" : "sixMonths")}</button>)}</div></div>
    <table className="sr-only"><caption>{text("salesPerformance")}</caption><thead><tr><th>{text("month")}</th><th>{text("revenue")}</th></tr></thead><tbody>{rows.map((row, index) => <tr key={index}><td>{tr(row.name)}</td><td>{money.format(row.sales)}</td></tr>)}</tbody></table>
  </section>;
}
