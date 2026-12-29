# 51 — Wireless Mobile Camera QR & Barcode Scanner

Date: 2026-12-29. Spec: Android phone as wireless scanner for the laptop
till, same Wi-Fi, offline, secure pairing, WebSocket delivery into the
active checkout cart. No rewrite, no new database, existing USB/HID and
webcam scanning untouched.

## Architecture (inspected first)

- Backend: Express 5 + Prisma/SQLite, cookie JWT auth (`requireAuth`),
  product scan lookup `GET /products/scan/:code` (barcode → SKU → variant
  barcode → NFS/QR payload). No `ws` dependency existed.
- Frontend: Next.js, `/api/*` rewritten to backend, ZXing already used by
  `CameraScannerModal`, customer-display pairing pattern (`/display?key=`)
  as precedent for a no-login device page.
- LAN HTTPS: bundled Caddy `--profile https` front door (self-signed) —
  required for phone camera (`getUserMedia` secure-context rule).

## What was built

### Backend (new files + 4-line server.js wiring)

- `backend/src/lib/wsServer.js` — dependency-free RFC6455 WebSocket server
  (handshake, masked-frame enforcement, fragmentation, ping/pong/close,
  64 KiB payload cap). No new dependency to install on the shop device.
- `backend/src/lib/scanLookup.js` — shared scan lookup replicating
  `/products/scan` precedence; `minimalProduct()` strips everything a
  phone must not see (never `purchasePrice`).
- `backend/src/lib/mobileScanner.js` — pairing/session core: crypto-random
  tokens stored SHA-256-hashed in `data/mobile-scanner.json` (atomic
  write), pairing expiry 10 min / single-use by default (configurable),
  device sessions 12 h, revoke, per-device rate limit 120 scans/min,
  duplicate protection (same device+code within configurable cooldown,
  default 1500 ms → ignored, no event), event ring buffer (100) with
  sequence numbers for polling.
- `backend/src/routes/mobileScanner.js` — REST + WS:
  `POST /pairing`, `GET /devices`, `DELETE /devices/:id`, `PUT /config`
  (admin) behind staff auth; `POST /claim` public + rate-limited;
  `POST /scan` with `x-scanner-session` header; `GET /events?since=`
  (staff) polling fallback; `GET /me` for the phone. WS
  `/api/mobile-scanner/ws`: first-message auth (scanner session token, or
  POS role verified from the staff session cookie), unauthenticated
  sockets closed 4401, revoked 4403, 25 s heartbeat, expired sessions
  dropped. Scan results reply to the phone; events broadcast to POS
  clients. Unknown codes broadcast a `scan-error` event so the till shows
  the error too.
- `backend/test/helpers.js`: test servers now get an isolated
  `NODEDR_DATA_DIR` (scanner persistence no longer touches real `data/`).

### Frontend

- `frontend/app/mobile-scanner/page.tsx` — standalone phone page (public
  path, pairing-token credential like `/display`): claim flow with device
  name, rear camera default, ZXing restricted to QR/EAN-13/EAN-8/UPC-A/
  UPC-E/Code 128/Code 39 + TRY_HARDER (faster on cheap phones), 1280×720
  ideal cap, continuous scanning, torch when the track supports it,
  camera switch + device select, pause/resume stopping the stream,
  auto-pause on tab hide, manual code entry, beep + vibration, last
  product card (photo/name/SKU/size/color/price/stock), recent history
  (20), connection pill + reconnect, disconnect, HTTPS warning with
  manual entry still available, expired/revoked → re-pair screen.
- `frontend/components/MobileScannerPanel.tsx` — till-side panel from POS
  Checkout → **Mobile scanner**: pairing QR + copyable link, editable
  phone-link (LAN) address with https/Caddy guidance and plain-http
  warning, expiry countdown, phones-allowed select, paired devices with
  connected status + revoke, duplicate-cooldown setting.
- `frontend/components/pos/MobileScannerListener.tsx` — POS subscription:
  WebSocket first, automatic 1 s polling fallback (covers proxies that
  don't forward upgrades), sequence dedupe across both transports,
  baseline on mount so old scans never replay into a fresh cart.
- `frontend/lib/mobileScanner.ts` — pure logic (duplicate guard, backoff
  500 ms→15 s, history, pairing URL, secure-context checks, WS client).
- POS integration: incoming phone scan runs the existing `handleScan`
  (same resolve → `addToCart`, variant picker, serial prompt, stock caps,
  quantity +1 on repeat after the cooldown). Unknown code → error toast +
  scan-error banner. HID scanner and webcam modal unchanged.
- i18n: 66 `mobileScanner.*` keys in en/es/ne (parity 2239).

## Pairing, step by step (for the owner)

1. Phone and laptop on the same shop Wi-Fi. For the phone camera, start
   the HTTPS front door once: `docker compose --profile https up -d`.
2. Till: POS Checkout → **Mobile scanner** → set *Phone link address* to
   `https://<laptop-LAN-IP>` → **Generate pairing QR**.
3. Phone camera scans the QR → page opens → name the phone → **Connect
   scanner** → allow camera.
4. Scan items; they appear in the till cart. Same item again = quantity
   +1. Panel lists paired phones; **Remove** revokes instantly.

## Security review

- Pairing token: 256-bit random, hashed at rest, 10 min expiry,
  single-use default; claim endpoint rate-limited (30/15 min/IP).
- Session token: hashed at rest, 12 h expiry, revocable per device;
  sent in WS first message / `x-scanner-session` header, never in a URL
  (pairing token is in the QR URL by necessity — short-lived, single-use,
  stripped from the phone URL after claim).
- Phone role can only claim, scan, and read its own session/config.
  Product data returned is minimal (no purchase price, no supplier, no
  customer data). No admin API is reachable with a scanner session.
- POS WS role requires a valid staff session cookie (same checks as
  `requireAuth`, incl. active account + tokenVersion).
- WS frames: client masking enforced, payload capped, auth within 5 s.
- Residual risks: anyone on the shop Wi-Fi who photographs a live pairing
  QR within its window can pair (mitigated by expiry/single-use/revoke);
  Caddy self-signed cert needs a one-time browser warning tap-through;
  tokens in phone localStorage are readable by anyone holding the unlocked
  phone until expiry/revoke.

## Testing

- Backend `test/mobile-scanner.test.js`: 22/22 — pairing/claim/expiry
  (pairing + session), revoke (incl. live socket close 4403), duplicate
  protection, unknown code, rate limit, multiple devices, config
  validation, persistence across restart with raw tokens never on disk,
  minimal-product stripping, lookup precedence, WS frame codec (RFC
  vector, masking, fragmentation, oversize), live WS echo/heartbeat,
  route-module HTTP+WS, full integration through real `server.js`
  (pair → claim → scan → events → config → revoke, both WS roles,
  POS-without-cookie rejected 4401).
- Frontend `test/mobile-scanner.test.ts`: 16/16 (duplicate guard, backoff,
  history, pairing URL, secure-context, event parsing/dedupe).
- Full regression: frontend 241/241, tsc clean; backend full suite and
  production build results recorded in checklist point 65.

## NOT TESTED / remaining

- Real Android phone + laptop on shop Wi-Fi (camera, torch, autofocus,
  low-light, Wi-Fi drop/reconnect, multi-phone) — owner device.
- Whether Next.js rewrite forwards WS upgrades in the Docker/Caddy path —
  polling fallback covers it either way; verify on device which transport
  is live.
- iOS Safari phone as scanner (torch/focus limits) — Android was the spec.
- Session token in localStorage vs httpOnly cookie (cookie would need a
  claim-set-cookie flow through the proxy; noted, not built).
