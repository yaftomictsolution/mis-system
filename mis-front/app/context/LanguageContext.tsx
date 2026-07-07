"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  LANGUAGE_EVENT,
  createTranslator,
  getLanguageDirection,
  readStoredLanguage,
  writeStoredLanguage,
} from "@/i18n";
import type { AppLanguage, TranslationOptions } from "@/i18n/types";

type LanguageContextValue = {
  language: AppLanguage;
  isDari: boolean;
  dir: "ltr" | "rtl";
  setLanguage: (language: AppLanguage) => void;
  t: (key: string, fallback?: string, options?: Omit<TranslationOptions, "fallback">) => string;
  tr: (text: string) => string;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>("en");

  useEffect(() => {
    setLanguageState(readStoredLanguage());
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const dir = getLanguageDirection(language);
    document.documentElement.lang = language === "dari" ? "fa-AF" : "en";
    document.documentElement.dir = dir;
    document.documentElement.setAttribute("data-language", language);
    document.body.dir = dir;
  }, [language]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const syncLanguage = () => {
      setLanguageState(readStoredLanguage());
    };

    window.addEventListener("storage", syncLanguage);
    window.addEventListener(LANGUAGE_EVENT, syncLanguage as EventListener);

    return () => {
      window.removeEventListener("storage", syncLanguage);
      window.removeEventListener(LANGUAGE_EVENT, syncLanguage as EventListener);
    };
  }, []);

  const value = useMemo<LanguageContextValue>(() => {
    const { t, tr } = createTranslator(language);
    return {
      language,
      isDari: language === "dari",
      dir: getLanguageDirection(language),
      setLanguage: (nextLanguage) => {
        setLanguageState(nextLanguage);
        writeStoredLanguage(nextLanguage);
      },
      t,
      tr,
    };
  }, [language]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used within LanguageProvider.");
  }
  return context;
}
