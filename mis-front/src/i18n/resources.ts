import type { AppLanguage, TranslationTree } from "@/i18n/types";
import { commonMessages } from "@/i18n/messages/common";
import { compatibilityMessages } from "@/i18n/messages/compat";
import { layoutMessages } from "@/i18n/messages/layout";
import { printMessages } from "@/i18n/messages/print";
import { accountingMessages } from "@/i18n/messages/accounting";
import { dashboardMessages } from "@/i18n/messages/dashboard";
import { authMessages } from "@/i18n/messages/auth";
import { financeSimpleMessages } from "@/i18n/messages/financeSimple";

export const LANGUAGE_STORAGE_KEY = "mis_language";
export const SYSTEM_PREFS_KEY = "mis_account_system_preferences_v1";
export const LANGUAGE_EVENT = "mis:language-changed";

export const resources: Record<AppLanguage, TranslationTree> = {
  en: {
    ...authMessages.en,
    ...dashboardMessages.en,
    ...accountingMessages.en,
    ...financeSimpleMessages.en,
    ...commonMessages.en,
    ...layoutMessages.en,
    ...printMessages.en,
    ...compatibilityMessages.en,
  },
  dari: {
    ...authMessages.dari,
    ...dashboardMessages.dari,
    ...accountingMessages.dari,
    ...financeSimpleMessages.dari,
    ...commonMessages.dari,
    ...layoutMessages.dari,
    ...printMessages.dari,
    ...compatibilityMessages.dari,
  },
};
