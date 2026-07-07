export type AppLanguage = "en" | "dari";

export type TranslationParams = Record<string, string | number | boolean | null | undefined>;

export type TranslationPluralValue = {
  zero?: string;
  one?: string;
  two?: string;
  other: string;
};

export type TranslationLeaf = string | TranslationPluralValue;

export type TranslationTree = {
  [key: string]: TranslationLeaf | TranslationTree;
};

export type TranslationOptions = {
  fallback?: string;
  params?: TranslationParams;
  count?: number;
};
