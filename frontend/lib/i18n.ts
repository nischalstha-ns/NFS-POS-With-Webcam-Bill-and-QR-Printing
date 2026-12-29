import { en, type TranslationKey } from "./locales/en";

// Bundle (audit 66 problem 8): English is the default + fallback, so it
// ships in the initial bundle. Nepali and Spanish are large dictionaries
// (~370KB of source together) and load as lazy chunks only when that
// language is actually selected — Spanish is hidden unless Advanced is
// on, so most shops never download it at all. Until a lazy dictionary
// arrives, translate() falls back to English, then the UI re-renders in
// the chosen language (I18nProvider holds the loaded dictionary).
export type Language = "en" | "ne" | "es";

export const DEFAULT_LANGUAGE: Language = "en";
export const LANGUAGE_COOKIE = "nodedr-pos-language";
export const LANGUAGE_STORAGE_KEY = "nodedr-pos-language";

export interface LanguageOption {
  code: Language;
  label: string;
  native: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: "en", label: "English", native: "English" },
  { code: "ne", label: "Nepali", native: "नेपाली" },
  { code: "es", label: "Spanish", native: "Español" },
];

export function isLanguage(value: unknown): value is Language {
  return value === "en" || value === "ne" || value === "es";
}

export type Dictionary = Record<TranslationKey, string>;

const cache: Partial<Record<Language, Dictionary>> = { en };
const pending: Partial<Record<Language, Promise<Dictionary>>> = {};

/** Load (once) and cache a language dictionary; English is instant. */
export function loadDictionary(language: Language): Promise<Dictionary> {
  const cached = cache[language];
  if (cached) return Promise.resolve(cached);
  pending[language] ??= (async () => {
    try {
      const dict =
        language === "ne"
          ? (await import("./locales/ne")).ne
          : (await import("./locales/es")).es;
      cache[language] = dict;
      return dict;
    } catch (err) {
      delete pending[language]; // allow a later retry (e.g. back online)
      throw err;
    }
  })();
  return pending[language];
}

/** Already-loaded dictionary for a language, or null if still lazy. */
export function cachedDictionary(language: Language): Dictionary | null {
  return cache[language] ?? null;
}

export type TranslateParams = Record<string, string | number>;

export function translateWith(
  dictionary: Dictionary | null,
  key: TranslationKey,
  params?: TranslateParams
): string {
  const value = dictionary?.[key] ?? en[key] ?? key;
  if (!params) return value;
  return value.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

export function translate(language: Language, key: TranslationKey, params?: TranslateParams): string {
  return translateWith(cachedDictionary(language), key, params);
}

export type { TranslationKey };
