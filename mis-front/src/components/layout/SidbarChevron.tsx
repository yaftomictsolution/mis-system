"use client";
import { useDispatch, useSelector } from "react-redux";
import { setSidebarOpen } from "@/store/uiSlice";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { RootState } from "@/store/store";
import { useLanguage } from "../../../app/context/LanguageContext";

export default function SidebarChevron() {
  const { sidebarOpen } = useSelector((state: RootState) => state.ui);
  const dispatch = useDispatch();
  const { t, isDari } = useLanguage();
  return <button onClick={() => dispatch(setSidebarOpen(!sidebarOpen))} className={`sidebar-collapse ${isDari ? "rotate-180" : ""}`} type="button" aria-expanded={sidebarOpen} aria-controls="workspace-navigation" aria-label={t(`dashboardDesign.${sidebarOpen ? "collapse" : "expand"}`)}>{sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}</button>;
}
