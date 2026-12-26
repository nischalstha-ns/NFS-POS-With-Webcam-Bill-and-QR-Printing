# 37 — POS keyboard accessibility (2026-12-26)
Status: PASSED (local, not pushed)
- Search combobox: ArrowUp/Down wrap + skip out-of-stock, first press highlights, Enter adds highlighted (no highlight+empty query opens review), Esc closes then clears; aria-activedescendant/listbox, scroll into view. Pure logic lib/posKeyboard.ts.
- Cart: arrows move lines, +/- and Left/Right adjust qty outside text fields, Delete removes, Enter review, Esc back to search; text editing never hijacked.
- Enter flow preserved: search add -> cart Enter review -> review Enter confirm -> Backspace return; focus restore + visible focus rings; shortcut hint in POS, i18n parity.
- Tests: pos-keyboard.test.ts; frontend 151/151, tsc+build pass. Real scanner/browser NOT TESTED.
