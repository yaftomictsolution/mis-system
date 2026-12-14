"use client";
import { useEffect } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { MotionConfig } from 'framer-motion'
import type { RootState } from '@/store/store'
import { setMobile } from '../../src/store/uiSlice'
import AuthGate from "@/components/auth/AuthGate";
import Sidebar from "@/components/layout/Sidebar";
import TopNav from "@/components/layout/TopNav";
import { useOfflinePolicyGuard } from "@/modules/offline-policy/offline-policy.engine";
import { useAutoSync } from "@/sync/useAutoSync";
import { usePrecacheRoutes } from "@/pwa/usePrecacheRoutes";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  
  const dispatch = useDispatch()
  const { isMobile, sidebarOpen } = useSelector((state: RootState) => state.ui)
  useAutoSync();
  useOfflinePolicyGuard();
  usePrecacheRoutes();
  useEffect(() => {
    const handleResize = () => {
      dispatch(setMobile(window.innerWidth < 1024))
    }
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [dispatch])

  return (
    <AuthGate>
      <MotionConfig reducedMotion="user"><div
        data-dashboard-i18n-root
        className="dashboard-shell flex h-dvh w-full font-sans overflow-hidden selection:bg-emerald-500/20 transition-colors duration-300"
      >
        <Sidebar />
        <div inert={isMobile && sidebarOpen ? true : undefined} className="dashboard-content flex-1 flex flex-col min-w-0 overflow-hidden relative">
          <TopNav />
          <main className="dashboard-main flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-[#2a2a3e] scrollbar-track-transparent">{children}</main>
        </div>
      </div></MotionConfig>
    </AuthGate>
  );
}
