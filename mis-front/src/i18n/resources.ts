import type { AppLanguage, TranslationTree } from "@/i18n/types";
import { commonMessages } from "@/i18n/messages/common";
import { compatibilityMessages } from "@/i18n/messages/compat";
import { layoutMessages } from "@/i18n/messages/layout";
import { printMessages } from "@/i18n/messages/print";

export const LANGUAGE_STORAGE_KEY = "mis_language";
export const SYSTEM_PREFS_KEY = "mis_account_system_preferences_v1";
export const LANGUAGE_EVENT = "mis:language-changed";

export const resources: Record<AppLanguage, TranslationTree> = {
  en: {
    ...commonMessages.en,
    ...layoutMessages.en,
    ...printMessages.en,
    ...compatibilityMessages.en,
  },
  dari: {
    ...commonMessages.dari,
    ...layoutMessages.dari,
    ...printMessages.dari,
    ...compatibilityMessages.dari,
  },
};
