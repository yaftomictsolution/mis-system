"use client";

import { useState } from "react";
import { Search, ChevronRight } from "lucide-react";
import { NAV_ITEMS } from "@/config/nav";
import { hasAnyPermission, hasAnyRole, type PermissionRequirement, type RoleRequirement } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import { useDispatch, useSelector } from "react-redux";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { setSidebarOpen } from "@/store/uiSlice";
import { useLanguage } from "../../../app/context/LanguageContext";

export default function SideContent() {
  const pathname = usePathname();
  const user = useSelector((state: RootState) => state.auth.user);
  const perms = user?.permissions || [];
  const roles = user?.roles || [];
  const { sidebarOpen, isMobile } = useSelector((state: RootState) => state.ui);
  const { tr, t, isDari } = useLanguage();
  const dispatch = useDispatch();
  const [search, setSearch] = useState("");
  const term = sidebarOpen ? search.trim().toLocaleLowerCase() : "";
  const permitted = NAV_ITEMS.map(group => ({ ...group, items: group.items.filter(item => {
    if (hasAnyRole(roles, "Admin")) return true;
    const permission = ("permission" in item ? item.permission : undefined) as PermissionRequirement | undefined;
    const role = ("role" in item ? item.role : undefined) as RoleRequirement | undefined;
    const matchesPermission = hasAnyPermission(perms, permission);
    const matchesRole = hasAnyRole(roles, role);
    return permission !== undefined && role !== undefined ? matchesPermission || matchesRole : matchesPermission && matchesRole;
  }) })).filter(group => group.items.length);
  const activePath = permitted.flatMap(group => group.items).filter(item => item.path === "/" ? pathname === "/" : pathname === item.path || pathname.startsWith(item.path + "/")).sort((a, b) => b.path.length - a.path.length)[0]?.path;
  const groups = permitted.map(group => ({ ...group, items: group.items.filter(item => !term || `${item.label} ${tr(item.label)} ${group.title} ${tr(group.title)}`.toLocaleLowerCase().includes(term)) })).filter(group => group.items.length);
  return <>
    {sidebarOpen && <div className="sidebar-search"><Search size={14} /><input id="sidebar-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t("dashboardDesign.search")} aria-label={t("dashboardDesign.search")} autoComplete="off" /></div>}
    <nav className="sidebar-scroll" aria-label={t("dashboardDesign.navigation")}>
      {groups.map(group => <section key={group.title} className="sidebar-group">
        {sidebarOpen && <h2 className="sidebar-group-title">{tr(group.title)}</h2>}
        {group.items.map(item => <Link key={item.path} href={item.path} prefetch={false} onClick={() => { if (isMobile) dispatch(setSidebarOpen(false)); }} title={!sidebarOpen ? tr(item.label) : undefined} aria-label={tr(item.label)} aria-current={item.path === activePath ? "page" : undefined} className="sidebar-nav-item">
          <item.icon size={18} strokeWidth={1.6} />
          {sidebarOpen && <span className="sidebar-nav-label">{tr(item.label)}</span>}
          {sidebarOpen && item.path === activePath && <ChevronRight size={12} className={`sidebar-nav-arrow ${isDari ? "rotate-180" : ""}`} />}
        </Link>)}
      </section>)}
      {groups.length === 0 && <p className="px-3 py-6 text-xs" style={{ color: "var(--text-muted)" }}>{t("dashboardDesign.noResults")}</p>}
    </nav>
  </>;
}
