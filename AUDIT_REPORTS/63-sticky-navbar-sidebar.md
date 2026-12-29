# 63 — Sticky navbar/sidebar + customer/supplier photos + offline face recognition (2026-12-29)

Owner asks, same push: "make the navbar and side bar sticky";
"also put the image in the supplier name and the customer detail it need
to put the image"; approved "Yes — offline face recognize bana, customer
photo bata match garne".

## 1. Sticky navbar + sidebar (app-wide)

Root cause: shell was `min-h-screen` with a static sidebar, so the whole
page scrolled and navbar/sidebar scrolled away.

- Shell root is now viewport-height (`h-dvh overflow-hidden`); only
  `<main>` scrolls, content passes under the sticky bars.
- Desktop navbar: `sticky top-0 z-30`, blur background + border.
  Mobile top bar sticky too.
- Left sidebar: `lg:sticky lg:top-0 lg:h-dvh`, brand + footer pinned,
  nav list scrolls independently (`overflow-y-auto overscroll-contain`).
  Mobile drawer + bottom nav unchanged.
- POS right checkout sidebar verified already full-height with internal
  scroll + sticky Grand Total footer (unchanged).
- Easy Mode / dark / light unaffected (same surface tokens).

## 2. Customer + supplier photos

- Additive migration `20270106000000_entity_photos`:
  `Customer.imageFile`, `Supplier.imageFile` (+ `CustomerFace` below).
  Bytes in `data/entity-images/` (content-hash names, magic-number
  sniffing PNG/JPEG/WebP, 800 KB cap — same rules as product photos).
- Upload via existing Take photo / Select from file field
  (camera capture + client compression): customer add form, customer
  edit, supplier add/edit dialog, and POS customer section for a NEW
  customer (photo saved when checkout creates them; ignored for
  existing customers).
- Avatar with initials fallback: customer list, customer history
  drawer, POS customer matches + selected customer, Udharo book
  (Lina + Dena Baki rows), supplier cards, supplier payable book.
- Permissions: cashier can view and add a photo when creating a
  customer; changing/removing an existing customer or supplier photo
  is manager/admin (403 otherwise, audited). Replace/remove supported.
- Image endpoints: `GET /api/customers/image/:name`,
  `GET /api/purchasing/suppliers/image/:name` (signed-in, immutable
  private cache, nosniff).

## 3. Offline face recognition (privacy-first)

- Engine: face-api.js tiny detector + tiny landmarks + recognition net,
  loaded ONLY from this shop server (`/models/*`) — no CDN, no cloud,
  works fully offline after setup. Model binaries (7.2 MB) are not
  committed (push is text-only); `scripts/download-face-models.sh`
  downloads them once with sha256 pins, `start.sh` runs it non-fatally
  on first start, `frontend/public/models/` is gitignored. Verified
  locally: all 8 files downloaded, hashes match, script re-run cached.
  If models are missing the UI shows setup help — never fakes a match.
- Enroll (Customers → Edit → Face recognition, manager/admin):
  descriptor computed on-device from the customer photo, explicit
  "Customer agreed to face recognition" consent checkbox required,
  descriptor stored AES-256-GCM encrypted (secretBox) in separate
  `CustomerFace` table with consent timestamp. Delete button, and
  deleting the photo also deletes face data (consent withdrawal).
- Recognize (POS customer section → "Recognize customer (camera)",
  cashier allowed): live preview, ~2 fps throttled detection (low-end
  friendly), multiple faces = clearest used, conservative threshold
  0.5 (face-api default 0.6 is loose when udharo money is involved),
  candidate card with photo/name/phone/udharo + dena baki, cashier
  must Confirm — never auto-attaches. No-match message, camera stops
  on match/close.
- Privacy: descriptors never in customer list/export payloads (list
  exposes only `faceEnrolled` boolean); descriptor list endpoint is
  audited as a bulk biometric read; enroll/delete/recognize-confirm
  audited.

## Recheck

- Frontend 309/309 (new sticky-shell 7, face-match 4), tsc clean,
  production build passes, i18n parity 2518/2518/2518 en/es/ne
  (entityPhoto + face keys; Nepali translated, Spanish keys present
  with English text for now).
- Backend: new entity-photos 2/2 (photo lifecycle/permissions/POS
  create; face consent/permissions/encrypted round-trip/confirm/
  photo-delete cascade). Full suite result in checklist point 76.
- Fresh-DB migrations exercised by backend test harness.

## NOT TESTED

- Shop-device visual (sticky bars at laptop resolution, avatars).
- Real camera face detection/recognition accuracy on device, model
  inference in shop browser, low-end PC frame rate.
- Docker rebuild picking up downloaded models on shop machine
  (script + start.sh hook syntax-checked; download verified here).
