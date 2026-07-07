"use client";

import { Provider } from "react-redux";
import { store } from "@/store/store";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { hydrateAuth } from "@/store/auth/authSlice";
import { ThemeProvider } from './context/ThemeContext'
import { LanguageProvider } from "./context/LanguageContext";
import CacheOnVisit from '@/pwa/CacheOnVisit';
import DebugRegister from '@/pwa/debugRegister';
import ToastHost from "@/components/ui/ToastHost";
import DashboardAutoTranslator from "@/components/layout/DashboardAutoTranslator";
import { ensureCacheSchemaCompatibility } from "@/sync/cacheSchema";
import { seedDefaultData } from "@/lib/seedData";
import { getStoredAuthToken, isOfflineSessionToken } from "@/lib/api";

function Bootstrap() {
  useEffect(() => {
    void ensureCacheSchemaCompatibility();
    void seedDefaultData();

    const token = getStoredAuthToken();
    const userRaw = localStorage.getItem("user");
    let user = null;

    if (userRaw) {
      try {
        user = JSON.parse(userRaw);
      } catch {
        user = null;
      }
    }

    const allowSession = Boolean(token) && (!navigator.onLine || !isOfflineSessionToken(token));

    store.dispatch(
      hydrateAuth({
        token: allowSession ? token : null,
        user: allowSession ? user : null,
      })
    );
  }, []);

  return null;
}

function GlobalAppEnhancers() {
  const pathname = usePathname();
  const isPrintRoute = pathname.startsWith("/print/");

  return (
    <>
      <DebugRegister />
      <CacheOnVisit />
      <Bootstrap />
      <DashboardAutoTranslator />
      {!isPrintRoute ? <ToastHost /> : null}
    </>
  );
}

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <Provider store={store}>
      <ThemeProvider>
        <LanguageProvider>
          <GlobalAppEnhancers />
          {children}
        </LanguageProvider>
      </ThemeProvider>
    </Provider>
  );
}
