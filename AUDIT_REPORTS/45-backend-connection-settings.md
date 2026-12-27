# 45 — Backend popup removed + Settings > Backend Connection (2026-12-27)

Owner request (Nepali): remove the "Backend not connected" popup, and make a
separate Settings section for backend connection with Supabase, Firebase and
other options to connect, with a test of whether it connected successfully.

## 1. What was removed

- `frontend/components/PwaManager.tsx`: the fixed bottom "Backend not
  connected — the shop device is unreachable…" alert banner (with Retry
  button) and its 30s health poll are deleted. Install and update banners
  remain. Locale keys `pwa.backendDown` / `pwa.backendRetry` removed from
  en/es/ne.
- Replacement: a subtle status dot in the AppShell header (desktop top bar
  and mobile header), green = backend answering, red = not answering, with
  tooltip + aria-label ("Backend connected" / "Backend not connected — open
  Settings > Backend"). Admins click it through to `/settings?tab=Backend`;
  cashiers see the dot only. It reuses the existing `useSyncStatus` 15s
  health poll; the sidebar-footer synced/unreachable line is unchanged.
- Billing actions that need the backend still fail gracefully with the
  existing toast/error paths — nothing blocks the POS screen anymore.

## 2. Settings > Backend (new tab, after Integrations)

Admin-only API; the tab shows a load-failed/retry state for non-admins.

- **Status card**: saved provider + last recorded test (result, time, detail).
- **Provider radio cards** (native radios, keyboard operable):
  - **Local Shop Device** (default) — this device's Express + SQLite.
  - **Supabase** — project URL + anon/publishable key (service_role-looking
    keys are refused with an explanation).
  - **Firebase** — project ID + web API key + optional Realtime Database URL.
  - **Custom Server** — base URL.
- **Test Connection** button tests the values currently in the form (saved
  or not) server-side and shows Connected/Failed, provider, latency ms,
  HTTP status and a plain-language reason. When the tested provider is the
  saved one, the result is recorded for the status card.
- **Save Connection** requires admin + password confirm (same pattern as
  Payments/Email). Changing the config clears the previous test result.
- **Honest scope note in the UI** (en/es/ne): the billing database always
  stays on the shop device (offline-first); connecting a cloud provider
  saves + verifies the connection for sync services and does not move shop
  data to the cloud automatically. No sync is half-built off this config;
  a real sync hook is future work.

## 3. Storage & security

- Additive migration `20261230000000_backend_connection`: `backendProvider`
  (default `local`), `backendConfigEnc`, `backendLastTestAt/Ok/Detail` on
  `ShopSettings`. Existing shops are untouched until an admin saves.
- Config (incl. keys) is AES-GCM encrypted via `lib/secretBox.js`;
  `backendConfigEnc` added to `SECRET_COLUMNS`, so `GET /api/settings`
  never returns it to anyone. The dedicated endpoint returns keys masked
  only (`abcd••••••••5678`); blank key field on save/test keeps the stored
  key. Cashier gets 403 on GET/PUT/test; anonymous 401.
- Server-side probe SSRF guards: http(s) only, https required for
  Supabase/Firebase RTDB, no credentials in URL, cloud-metadata addresses
  refused (169.254.0.0/16, metadata.google.internal, 100.100.100.200),
  redirects not followed, 8s timeout. A custom LAN server stays allowed
  (legitimate shop use; admin + password to save).

## 4. Test logic per provider (real probes, honest interpretation)

Result shape: `{ ok, reachable, status, latencyMs, detail }`. `ok` only
when the service answered **and** accepted what was sent; a reachable-but-
rejected answer is reported as failed with the reason, never upgraded.

- **Local**: DB ping (`SELECT 1`) on the shop device.
- **Supabase**: `GET {url}/rest/v1/` with `apikey` + `Authorization: Bearer`
  headers. 200 = connected; 401/403 = project reached, key rejected;
  404 = no REST API at that URL; other = not confirmed.
- **Firebase**: `GET firestore.googleapis.com/v1/projects/{id}/databases/(default)/documents?key={apiKey}&pageSize=1`.
  200 = connected; 400 API_KEY_INVALID = key rejected; 403 = project
  reached but rules/permissions deny (not confirmed); 404 = project or
  Firestore not found. Optional RTDB URL additionally probed
  (`/.json?shallow=true`) and reported, never upgrades a failed result.
- **Custom**: `GET {url}/health`, on 404 falls back to `{url}/api/health`.
  200 = connected (notes when body reports ok); 401/403 = reached but auth
  required; other = not confirmed. Network error/timeout = unreachable
  with a check-your-connection message.

Probe detail strings are server-generated English; all UI labels are
localized en/es/ne.

## 5. Tests

- Backend `test/backend-connection.test.js` (5 tests): config validation +
  SSRF guards, masking/merge, interpretation table, mock-fetch probes for
  all four providers (incl. custom /health→/api/health fallback and
  unreachable), full API flow (default local, password-required save,
  masked response, invalid config 400, local test records result, cashier
  403s + no config in settings payload, anonymous 401).
- Frontend `test/backend-connection.test.ts` (3 tests): banner removed +
  dot present + admin link, tab/providers/test/password wiring, locale
  keys en/es/ne + banner keys gone. `pwa.test.ts` updated.
- Results: frontend 170/170, locale parity 1856/1856/1856, `tsc --noEmit`
  clean, production build passes. Backend: new file 5/5; full suite result
  recorded in the checklist entry.

## 6. Honest limits / NOT TESTED

- No live Supabase/Firebase project was probed from this environment —
  probe behaviour is verified against mocked responses matching each
  provider's documented status semantics. First real test is on the
  owner's device with his own project keys.
- Saving a cloud provider does not sync or move data (stated in UI).
  A future sync engine can consume this config; none is built here.
- Real-browser visual check of the dot/tab (desktop + mobile, dark mode)
  NOT TESTED — owner device.
- Firebase probe validates project + web API key via Firestore; a project
  with only Realtime Database (no Firestore) will report 404 with that
  explanation even if RTDB is fine — the optional RTDB line still reports
  its own result.
