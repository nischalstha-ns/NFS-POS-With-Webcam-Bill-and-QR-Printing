# 59 — Easy Mode must not change language (2026-12-29)

Nischal: "While clicking easy mode the language is being changing to Nepali."

## Root cause
`frontend/components/EasyModeToggle.tsx` deliberately called
`setLanguage("ne")` when Easy Mode was switched on (original Easy Mode
design assumed a Nepali-speaking operator). That overrode the user's own
language choice every time.

## Fix
- Removed the forced `setLanguage("ne")` from `EasyModeToggle`; the toggle
  now only flips Easy Mode and shows the on/off toast.
- Easy Mode and language are independent, persisted separately
  (Easy Mode: `nfs-pos-easy-mode[-userId]` localStorage; language:
  `LANGUAGE_STORAGE_KEY` localStorage + cookie via `I18nProvider`).
- No auto-switch-back: a user previously switched to Nepali stays on
  Nepali until they change it themselves in the language toggle.
- Verified no other `setLanguage` callers exist outside
  `I18nProvider`/`LanguageToggle`.

## Tests
- `frontend/test/autosave-easy.test.ts`: assertion flipped from
  `setLanguage("ne")` present to `setLanguage` absent in the toggle —
  toggling Easy Mode on/off cannot touch language either way.
- Full recheck: frontend 293/293, `tsc --noEmit` clean, production build
  passes, backend full suite (see checklist point 72), i18n parity
  unchanged (no locale keys touched).

## NOT TESTED
Shop-device visual toggle trial.

## Addendum — compact search in Products header (same day)
Nischal: search should be beside the "Products" heading, right side of
the product section top bar; the full-width search card took too much
space. Implemented: big search Card removed; compact search/barcode
field (min 220px, max-w-md, flex-1) rendered right-aligned in the
Products header row via `ProductGrid` `searchNode` prop (heading left,
search + sort/filter/view right, wraps on small screens). Suggestions
dropdown anchored right under the field (wider, min(34rem,90vw)).
Last-scanned banner compact, only when present. Keyboard hint line
removed as a full-width row; now the search field tooltip (ShortcutHelp
dialog unchanged). Focus/Enter/scanner/arrows preserved — same input,
handlers and refs, layout-only move.
Tests: pos-layout layout-order test updated (searchNode in header,
right of heading, single field, hint tooltip); frontend 293/293,
tsc clean, build passes.
