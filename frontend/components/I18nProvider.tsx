"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_COOKIE,
  LANGUAGE_OPTIONS,
  LANGUAGE_STORAGE_KEY,
  cachedDictionary,
  loadDictionary,
  translateWith,
  type Dictionary,
  type Language,
  type TranslateParams,
  type TranslationKey,
} from "@/lib/i18n";

interface I18nContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  toggleLanguage: () => void;
  t: (key: TranslationKey, params?: TranslateParams) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  initialLanguage = DEFAULT_LANGUAGE,
  children,
}: {
  initialLanguage?: Language;
  children: ReactNode;
}) {
  const [language, setLanguageState] = useState<Language>(initialLanguage);
  // Nepali/Spanish dictionaries are lazy chunks (audit 66 problem 8):
  // English renders until the chosen dictionary arrives, then the whole
  // UI swaps. Switching back is instant (cached in lib/i18n).
  const [dictionary, setDictionary] = useState<Dictionary | null>(() =>
    cachedDictionary(initialLanguage)
  );

  useEffect(() => {
    let cancelled = false;
    loadDictionary(language)
      .then((dict) => {
        if (!cancelled) setDictionary(dict);
      })
      .catch(() => {
        // Chunk failed to load (offline first visit): stay on English
        // fallback rather than blank strings; next switch retries.
        if (!cancelled) setDictionary(cachedDictionary(DEFAULT_LANGUAGE));
      });
    return () => {
      cancelled = true;
    };
  }, [language]);

  useEffect(() => {
    document.documentElement.setAttribute("lang", language);
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // localStorage unavailable — cookie below still persists the choice.
    }
    document.cookie = `${LANGUAGE_COOKIE}=${next};path=/;max-age=31536000;samesite=lax`;
  }, []);

  const toggleLanguage = useCallback(() => {
    const codes = LANGUAGE_OPTIONS.map((o) => o.code);
    const next = codes[(codes.indexOf(language) + 1) % codes.length];
    setLanguage(next);
  }, [language, setLanguage]);

  const t = useCallback(
    (key: TranslationKey, params?: TranslateParams) => translateWith(dictionary, key, params),
    [dictionary]
  );

  const value = useMemo(
    () => ({ language, setLanguage, toggleLanguage, t }),
    [language, setLanguage, toggleLanguage, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useTranslation() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useTranslation must be used within an I18nProvider");
  return ctx;
}
