"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Building2, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useDispatch, useSelector } from "react-redux";
import type { RootState } from "@/store/store";
import { setSidebarOpen } from "@/store/uiSlice";
import SystemStatus from "./SystemStatus";
import SidebarChevron from "./SidbarChevron";
import SideContent from "./SideContent";
import { useLanguage } from "../../../app/context/LanguageContext";

export default function Sidebar() {
  const dispatch = useDispatch();
  const { sidebarOpen, isMobile } = useSelector((state: RootState) => state.ui);
  const { t } = useLanguage();
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!isMobile || !sidebarOpen) return;
    aside.current?.querySelector<HTMLInputElement>("input")?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") dispatch(setSidebarOpen(false));
      if (event.key !== "Tab") return;
      const elements = aside.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled])');
      if (!elements?.length) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keyboard);
    return () => { document.removeEventListener("keydown", keyboard); document.querySelector<HTMLButtonElement>('.topnav-shell button[aria-controls="workspace-navigation"]')?.focus(); };
  }, [dispatch, isMobile, sidebarOpen]);
  return <>
    <AnimatePresence>{isMobile && sidebarOpen && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => dispatch(setSidebarOpen(false))} className="fixed inset-0 bg-black/45 backdrop-blur-sm" style={{ position: "fixed", zIndex: 40 }} aria-hidden="true" />}</AnimatePresence>
    <aside ref={aside} id="workspace-navigation" className="sidebar-shell flex flex-col" data-no-auto-translate="true" data-expanded={sidebarOpen} style={{ position: isMobile ? "fixed" : "relative", zIndex: 50 }} aria-label={t("dashboardDesign.navigation")} aria-hidden={isMobile && !sidebarOpen ? true : undefined} inert={isMobile && !sidebarOpen ? true : undefined}>
      <div className="sidebar-brand">
        <Link href="/" className="sidebar-brand-mark" aria-label={t("layout.sidebar.brand", "MIS SYSTEM")} onClick={() => { if (isMobile) dispatch(setSidebarOpen(false)); }}><Building2 size={22} strokeWidth={1.7} /></Link>
        {sidebarOpen && <div className="min-w-0"><p className="sidebar-brand-name">{t("layout.sidebar.brand", "MIS SYSTEM")}</p><p className="sidebar-brand-note">{t("dashboardDesign.brandNote")}</p></div>}
        {isMobile ? <button type="button" className="sidebar-collapse" onClick={() => dispatch(setSidebarOpen(false))} aria-label={t("dashboardDesign.closeMenu")}><X size={17} /></button> : <SidebarChevron />}
      </div>
      <SideContent />
      {sidebarOpen && <SystemStatus />}
    </aside>
  </>;
}
