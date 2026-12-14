import { translateUiText } from "@/lib/uiTranslations";
import { translateAccountingText } from "@/i18n/messages/accounting";
import { translateLegacyText } from "@/i18n/legacyText";
import { LANGUAGE_EVENT, LANGUAGE_STORAGE_KEY, SYSTEM_PREFS_KEY, resources } from "@/i18n/resources";
import type {
  AppLanguage,
  TranslationLeaf,
  TranslationOptions,
  TranslationParams,
  TranslationTree,
} from "@/i18n/types";

function isTranslationLeaf(value: unknown): value is TranslationLeaf {
  if (typeof value === "string") return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;

  // A module can have an "other" label without being a plural message.
  const pluralKeys = new Set(["zero", "one", "two", "other"]);
  return "other" in value && Object.entries(value).every(([key, text]) => pluralKeys.has(key) && typeof text === "string");
}

function normalizeLanguage(value: unknown): AppLanguage {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "dari" || raw === "fa" || raw === "fa-af" || raw === "persian") {
    return "dari";
  }
  return "en";
}

function readSystemPrefsLanguage(): AppLanguage | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(SYSTEM_PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { language?: unknown };
    return normalizeLanguage(parsed.language);
  } catch {
    return null;
  }
}

export function readStoredLanguage(): AppLanguage {
  if (typeof window === "undefined") return "en";

  try {
    const dedicated = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (dedicated) {
      return normalizeLanguage(dedicated);
    }
  } catch {
    // Ignore and fall back to the system preferences payload.
  }

  return readSystemPrefsLanguage() ?? "en";
}

export function writeStoredLanguage(language: AppLanguage): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Ignore localStorage write failures and keep syncing the preferences payload below.
  }

  try {
    const raw = window.localStorage.getItem(SYSTEM_PREFS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    parsed.language = language === "dari" ? "Dari" : "English";
    window.localStorage.setItem(SYSTEM_PREFS_KEY, JSON.stringify(parsed));
  } catch {
    window.localStorage.setItem(
      SYSTEM_PREFS_KEY,
      JSON.stringify({
        language: language === "dari" ? "Dari" : "English",
      })
    );
  }

  window.dispatchEvent(new CustomEvent(LANGUAGE_EVENT, { detail: { language } }));
}

export function getLanguageDirection(language: AppLanguage): "ltr" | "rtl" {
  return language === "dari" ? "rtl" : "ltr";
}

function getNestedValue(tree: TranslationTree, path: string): TranslationLeaf | undefined {
  if (!path.trim()) return undefined;

  const segments = path.split(".").filter(Boolean);
  let current: TranslationTree | TranslationLeaf | undefined = tree;

  for (const [index, segment] of segments.entries()) {
    if (!current || isTranslationLeaf(current) || typeof current !== "object") {
      return undefined;
    }

    // Tax rule labels use literal keys such as "taxRule_brt.rate_percent".
    if (!(segment in current)) {
      const literal = current[segments.slice(index).join(".")];
      return isTranslationLeaf(literal) ? literal : undefined;
    }
    current = current[segment] as TranslationTree | TranslationLeaf | undefined;
  }

  return isTranslationLeaf(current) ? current : undefined;
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;

  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const value = params[key];
    return value === null || value === undefined ? "" : String(value);
  });
}

function resolvePluralValue(value: TranslationLeaf, count?: number): string {
  if (typeof value === "string") return value;

  if (typeof count === "number") {
    if (count === 0 && value.zero) return value.zero;
    if (count === 1 && value.one) return value.one;
    if (count === 2 && value.two) return value.two;
  }

  return value.other;
}

export function translateKey(language: AppLanguage, key: string, options: TranslationOptions = {}): string {
  const localized =
    getNestedValue(resources[language], key) ??
    getNestedValue(resources.en, key);

  if (!localized) {
    const fallback = options.fallback ?? key;
    return translateText(language, interpolate(fallback, { ...options.params, count: options.count }));
  }

  return interpolate(resolvePluralValue(localized, options.count), {
    ...options.params,
    count: options.count,
  });
}

export function translateText(language: AppLanguage, value: string): string {
  if (language !== "dari") return value;

  const accountingText = translateAccountingText(value);
  if (accountingText) return accountingText;

  const legacyTranslated = translateLegacyText(language, value);
  if (legacyTranslated && legacyTranslated !== value) {
    return legacyTranslated;
  }

  return translateUiText(value, true);
}

export function createTranslator(language: AppLanguage) {
  return {
    t: (key: string, fallback?: string, options?: Omit<TranslationOptions, "fallback">) =>
      translateKey(language, key, { fallback, ...options }),
    tr: (text: string) => translateText(language, text),
  };
}

export { LANGUAGE_EVENT, LANGUAGE_STORAGE_KEY, SYSTEM_PREFS_KEY, normalizeLanguage };
