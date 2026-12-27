# 44 — POS Checkout UI/UX redesign (three-column, resizable checkout sidebar)

Date: 2026-12-27. Scope: layout/presentation only. No business logic, API,
DB, offline, scanner, payment, keyboard-shortcut or inventory behaviour
changed. Step-wise Enter (42), state machine, F2–F6, arrows, Nepal
payments, split, exchange, cart draft all preserved untouched.

## Inspection findings (before)

- `frontend/app/(app)/pos/page.tsx` (~1,800 lines, single component):
  header + steps + `lg:grid-cols-3` — cart card spanning 2 cols, right
  column a stack of 4 cards (Customer, Exchange, Discount+Payment,
  Totals). Whole page scrolled inside AppShell `<main overflow-y-auto>`.
- `frontend/components/AppShell.tsx`: fixed 232px left nav on lg (static
  in flex row), drawer + bottom nav below lg, desktop top bar. Main is
  `max-w-[1440px] p-4 sm:p-6 lg:p-8 overflow-y-auto`.
- CSS: Tailwind 4 + design tokens in `app/globals.css`; global
  `:focus-visible` ring; reduced-motion respected.
- State: all checkout state local to POS page; `lib/checkoutMachine.ts`
  step machine; `lib/posKeyboard.ts` search/cart keys; cart draft in
  localStorage. PaymentStep/PaymentReview are `fixed inset-0 z-[60]`
  overlays — unaffected by column layout.
- Problems: totals/Review button scrolled away on long carts; right
  column not resizable/collapsible; no drawer on small screens (panel
  below cart); empty cart was a plain line of text; cart rows had no
  product image; search scrolled away with long carts.

## Design implemented

Three columns on desktop: existing fixed AppShell nav | flexible center
(header, steps, search, cart — independent `overflow-y-auto` scroll,
sticky search bar) | sticky right checkout sidebar, full height
(`lg:h-[calc(100dvh-7.6rem)]` root, `overflow-hidden`, so the panel and
its footer stay in viewport while only the center scrolls).

- **Resize**: drag handle on panel's left edge (pointer capture,
  drag-left widens), bounds 300–560px and ≤45% viewport; keyboard
  resize when handle focused (←/→ ±16px, Home/End min/max),
  `role="separator"` with aria-valuemin/max/now.
- **Collapse/expand**: header toggle; collapsed = 56px rail with expand
  button + vertical grand total. Width + collapsed persisted per user
  (`localStorage nfs-pos-layout:<userId>`).
- **Drawer (below lg)**: same single DOM node becomes fixed slide-in
  drawer (92vw max 430px), backdrop click/Esc closes, focus trap +
  focus restore, close button. Floating total bar above bottom nav
  opens it and always shows the payable/refund total.
- **Collapsible sections**: Customer, Exchange/Return (accent),
  Discount, Payment — compact headers with icons, summary badges
  (customer name, return total, discount amount, payment method),
  `aria-expanded`/`aria-controls`, open state persisted. Defaults:
  Customer + Payment open, Exchange + Discount closed.
- **Sticky footer**: sections scroll internally (`overscroll-contain`)
  above a fixed footer with item count + method, full payment summary
  rows, large tabular Grand Total/refund, change/shortfall notes, and
  the advance/Review button — permanently visible.
- **Center polish**: sticky search, richer empty state (icon + hint),
  cart row thumbnails + hover matching keyboard highlight, table
  `min-w-[540px]` instead of `min-w-max` (less horizontal clipping).
- New pure logic `lib/posLayout.ts` (clamp/drag/keyboard/drawer/
  persistence parsing) + `components/pos/CheckoutSidebar.tsx`
  (sidebar + section). No new dependencies, no duplicate components.
- i18n: +6 keys en/es/ne (`pos.checkoutPanel`, expand/collapse/resize,
  open/close checkout); parity 1816/1816/1816. Existing
  `pos.itemsCount` reused.

## Validation (before → after)

- Before: frontend tests 159/159.
- After: frontend tests **167/167** (+8 new `test/pos-layout.test.ts`:
  width clamp, viewport cap, drag direction, keyboard resize, drawer
  breakpoint, section toggle, prefs parse/round-trip/malformed,
  per-user storage key).
- `tsc --noEmit` clean. Production build passes (24 routes, /pos ƒ).
- ESLint on touched files: only 3 pre-existing issues in page.tsx
  (setState-in-effect line 91, unused `Star`, unused `maxRedeemable`) —
  untouched lines, not introduced here.
- Checkout handlers/state machine/scanner code paths not modified;
  existing checkout-machine/pos-keyboard/settle/nepal tests all pass.

## Remaining issues / NOT TESTED

- Real-browser visual check (desktop/laptop/tablet/mobile widths, drag
  feel, drawer animation, dark mode) — NOT TESTED, owner device.
- Root height assumes AppShell top bar + main padding (7.6rem); if the
  update banner is showing, main scrolls slightly to reveal the footer.
- Esc closing the mobile drawer while a payment overlay is open may also
  close the drawer underneath (overlay itself unaffected).
- Collapsed rail hides section content on desktop by design; expanding
  restores it with state intact.
