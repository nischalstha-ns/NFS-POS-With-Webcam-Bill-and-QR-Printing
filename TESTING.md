# Testing

```sh
cd backend && npm test     # node --test test/*.test.js (real server, throwaway SQLite)
cd frontend && npm test    # node --test test/*.test.ts
cd frontend && npx tsc --noEmit && npm run build
```

- Backend tests spin the real server against a throwaway DB and cover
  checkout duplicates/oversell, Nepal payments, PAN billing, unit QR,
  backup/restore, security/permissions, reports/admin dashboard and the
  system check. One known VM loopback false-positive may appear in some
  sandboxes (fake-IP test) — verify it is that test, not a regression.
- Frontend tests cover POS keyboard/step-wise Enter, layout, bulk entry,
  codes UI, payments, Easy Mode and i18n-relevant logic.
- **NOT TESTED by software:** real thermal/label printers, USB scanner,
  webcam, phone pairing, cash drawer and the shop PC itself. Those need a
  device check; reports in `AUDIT_REPORTS/` mark them NOT TESTED rather
  than claiming a pass.
- Before pushing: run both suites + typecheck + build together, then push
  once (owner rule: recheck everything together, then push).
