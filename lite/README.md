# NFS POS Lite — 32-bit antiX edition

**Ho, 32-bit PC ma chalchha.** Full NFS POS (Docker + Node 20, 64-bit) tyo
Windows 7 / 32-bit 2GB PC ma chaldaina, tara yo Lite tyahi PC ko lagi
banayeko ho: **Python 3 standard library matra** — Docker chhaina, Node
chhaina, pip package chhaina. Server ~24MB RAM linchha (measured), 2GB ma
browser sangai maja le pugchha.

Part of NFS POS, based on NodeDR POS by Raktim Ranjit (AGPL-3.0, see
`../LICENSE` / `../NOTICE.md`).

## Install (antiX 26 386-full)

1. antiX 32-bit install gara (download: https://antixlinux.com/download/ →
   antiX-26.1-Full 32bit). Live USB bata pahila test gara.
2. Yo repo ko `lite/` folder PC ma copy gara (pendrive / git clone).
3. Terminal ma:

   ```sh
   cd lite
   sh install-antix.sh
   # purano full NFS POS data cha bhane:
   sh install-antix.sh /path/to/data/pos.db
   ```

4. Desktop ko **NFS POS Lite** icon click gara → browser ma
   `http://127.0.0.1:1995` khulchha. First time admin password set gara.
5. Settings ma shop name, address, **9-digit PAN** save gara.

Windows 7 ma pani Python 3.8 install garera `python nfs_lite.py` chalauna
milchha, tara Windows 7 unpatched chha — antiX nai recommended.

## Ke ke chha (core shop work)

- **Billing**: barcode/name + Enter = item add, F2 search, F9 payment,
  Enter = bill + print. Discount, change, udharo (customer chhane pachhi).
- **Nepal payments matra**: Cash / Card / eSewa / FonePay / QR / Split.
  eSewa/FonePay/QR ID Settings bata dekhinchha, paisa aayeko cashier le
  confirm garne (gateway chhaina). UPI chhaina.
- **PAN/VAT bill**: fiscal-year sequential bill number (jस्तै `2083/84-0001`),
  BS + AD date, seller PAN, customer PAN, VAT-registered bhaye 13% breakup
  (price VAT-inclusive). 80mm print layout, browser print bata.
  **Format IRD-prescribed field jasto matra ho — yo software IRD-approved
  hoina, CBMS connected chhaina.**
- **Inventory**: add/edit, NFS code auto, barcode, cost/price/stock,
  low-stock highlight, CSV download.
- **Customers**: phone, PAN, udharo balance, due tirne record.
- **Reports**: date-range sales, payment breakdown, gross/net profit approx,
  expense, top products, low stock, sales CSV.
- **Import**: full NFS POS ko `data/pos.db` bata Product / Customer /
  ShopSettings (PAN, eSewa/FonePay ID sahit) import; duplicate barcode/phone
  skip huncha. Source file read-only khulchha, kei bigardaina.
- **Backup**: Settings bata DB download, wa `~/nfs-lite-data/nfs-lite.db`
  file pendrive ma copy. Data tyahi eutai file ma chha.
- **Login**: admin password (PBKDF2 hash), session cookie. Default
  `127.0.0.1` matra suncha — arko device bata kholnu pare
  `--host 0.0.0.0` (shop LAN matra, internet ma nakhola).

## Full NFS POS bhanda ke chhaina (honest limits)

Lite core matra ho. Full ma bhako tara Lite ma **nabhayeko**: webcam/face
recognition, mobile scanner pairing, ESC/POS direct USB printing + label/QR
printing, variants (size×color), serial/IMEI, purchase order/supplier
payable, returns/exchange, held cart, shifts, multi-branch/cloud sync,
loyalty, bulk Excel import, product photo, roles/permissions (Lite ma
eutai admin), auto-update. Ti chahiyo bhane 64-bit device ma full NFS POS,
yo PC terminal ko rup ma.

## Test

```sh
python3 -m unittest discover -s lite/tests -v   # 7 tests
```

NOT TESTED: real antiX 32-bit PC, real printer (browser print dialog bata
jancha), barcode scanner hardware (keyboard jasari type garne scanner
Enter pathauchha, tyo flow test bhayeko chha software bata matra).
