# 39 — Global keyboard/Enter accessibility (2026-12-26)
Status: PASSED (local, not pushed)
Shared: lib/keyboard.ts + hooks/useKeyboard.ts (typing-target guard, IME, modal ownership), Modal focus trap/restore, Combobox/Select arrows+type-filter, global focus-visible ring, skip-to-content, sidebar arrows/Enter, ShortcutHelp dialog (? key + button), Alt+digit section jumps, Ctrl+K search preserved, Esc closes + focus return.
Audit table (section | before | fix):
Dashboard | links tab-only | focus ring, skip link, Alt+jump, shortcut help
POS | arrows unreliable | see 37; state machine/scanner preserved
Inventory/Products | form mouse-heavy | see 38 + shared modal/combobox
Purchasing | tables/forms tab-only | row arrows/Enter, Enter-advance forms
Customers | list/forms | row nav, modal trap/restore
Sales/Invoices | table mouse | row arrows/Enter opens, checkbox Space
Reports | filters tab-only | focus ring, Enter-advance, dropdown keys
Codes | tabs/buttons | tab arrows, dialog focus, see 36
Team | forms/modals | Enter-advance, trap/restore
Settings | tabs/forms | tab arrows, Enter-advance, combobox keys
Global search Ctrl+K | existed | arrows/Enter/Esc verified via shared logic
Sidebar | tab through all | arrow/Enter nav, skip link
Modals/dialogs | Esc inconsistent | trap, Esc close, focus restore everywhere via Modal
Tables/lists | click only | arrow rows, Home/End, PageUp/Down, Enter open
Forms | Enter submit-or-nothing | Enter advances, last submits, textarea newline kept
BLOCKED: none for keyboard; visual/browser + hardware NOT TESTED (no browser in VM).
Tests: keyboard.test.ts; frontend 151/151, tsc+build pass; i18n parity 1792 en/es/ne.
