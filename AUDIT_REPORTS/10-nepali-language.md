# Phase 3 · Point 10: Nepali language option

### Point 10: Nepali (नेपाली) locale

- **Review:** Existing i18n system (`frontend/lib/i18n.ts`, `I18nProvider`, `LanguageToggle`, cookie persistence in `app/layout.tsx`, locales en/es with 1359 keys each).
- **Current Status:** Done. Full Nepali locale `frontend/lib/locales/ne.ts` (1359/1359 keys, Devanagari), wired into the language switcher as "नेपाली" between English and Spanish; choice persists via the same localStorage + cookie mechanism; `<html lang>` updates to `ne`; toggle cycles en → ne → es.
- **Issues Found:**
  1. (Medium, fixed) `toggleLanguage` was hard-coded en↔es; would have skipped Nepali.
  2. (Low, noted) India-tax terminology (GST/GSTIN/PAN/UPI/HSN) kept untranslated in Nepali strings — accurate to current app behaviour; a Nepal VAT/PAN localization pass is separate work.
  3. (Low, noted) Split-sentence fragment keys (settings help texts assembled around links) translated to read naturally assembled, but exact JSX assembly not visually verified.
- **Root Cause:** Only en/es locales existed; language type/options hard-coded in three places.
- **Corrections Applied:** Created `ne.ts` mirroring en.ts structure/order exactly; extended `Language` type, `LANGUAGE_OPTIONS`, `isLanguage`, dictionaries in `lib/i18n.ts`; `toggleLanguage` now cycles `LANGUAGE_OPTIONS`. Storage/cookie keys unchanged so existing preferences survive.
- **Files Modified:** `frontend/lib/locales/ne.ts` (new), `frontend/lib/i18n.ts`, `frontend/components/I18nProvider.tsx`.
- **Testing:** Programmatic parity check (key sets en/ne/es, per-key placeholder sets, leading/trailing spaces); `tsc --noEmit` (the `Record<TranslationKey,string>` type also enforces completeness at compile time).
- **Test Results:** Pass — 1359/1359 keys, 0 placeholder mismatches, 0 space mismatches, typecheck clean. 14 values intentionally identical to English (POS, SKU, GST, GSTIN, PAN, HSN, UPI, WhatsApp, VERI*FACTU, consumer key/secret, one pure-placeholder string). Visual check of Nepali screens on a real device NOT TESTED — owner: switch language to नेपाली and eyeball Settings/POS screens, especially help-text fragments.
- **Remaining Issues:** New Phase 3 UI strings (variants/exchange/search/sidebar QR) added to en/es/ne together in their own points to keep parity. Receipt/print language still follows shop settings, not UI language (pre-existing behaviour).
- **Final Assessment:** Complete. Nepali is a first-class language option with full coverage.
