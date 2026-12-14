"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { ArrowUpRight, TrendingDown, TrendingUp, type LucideIcon } from "lucide-react";
import { useLanguage } from "../../../app/context/LanguageContext";
import { translateUiText } from "@/lib/uiTranslations";

interface StatCardProps {
  title: string; value: string | number; subtitle?: string; icon: LucideIcon;
  color: "blue" | "amber" | "emerald" | "orange" | "red" | "purple" | "slate";
  trend?: { value: string; isPositive: boolean }; delay?: number; to?: string;
}
export function StatCard({ title, value, subtitle, icon: Icon, color, trend, delay = 0, to }: StatCardProps) {
  const { isDari } = useLanguage();
  const TrendIcon = trend?.isPositive ? TrendingUp : TrendingDown;
  const content = <>
    <div className="dash-stat-top"><p className="dash-stat-label">{translateUiText(title, isDari)}</p><span className="dash-stat-icon"><Icon size={16} strokeWidth={1.7} /></span></div>
    <div className="flex items-end justify-between gap-2"><p className="dash-stat-value">{typeof value === "number" ? new Intl.NumberFormat(isDari ? "fa-AF" : "en-US").format(value) : value}</p>{to && <ArrowUpRight size={15} style={{ color: "var(--text-muted)" }} />}</div>
    {subtitle && <p className="dash-stat-note">{translateUiText(subtitle, isDari)}</p>}
    {trend && <p className={`flex items-center gap-1 text-[10px] ${trend.isPositive ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}><TrendIcon size={12} />{trend.value}<span style={{ color: "var(--text-muted)" }}>{translateUiText("vs last month", isDari)}</span></p>}
  </>;
  return <motion.div initial={{ opacity: 0, y: 9 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .35, delay: Math.min(delay, .25) }} className="min-w-0">{to && to !== "#" ? <Link href={to} className="dash-stat" data-tone={color}>{content}</Link> : <div className="dash-stat" data-tone={color}>{content}</div>}</motion.div>;
}
