# Notice

NFS-POS is a modified version of **NodeDR POS** by **Raktim Ranjit**
(<https://github.com/Raktim94/nodedr-pos>), used under the GNU Affero
General Public License v3.0 (see `LICENSE`). Per AGPL §5, this notice
records that the work has been changed from the original.

Modifications for Nischal Fancy Store (2026) include, among others:

- Permanent sequential NFS product codes (NFS-001, NFS-002, …) with
  QR/barcode label printing, admin-only visibility, and reserved codes
  generated from the admin sidebar.
- Rebrand from NodeDR POS to NFS-POS (name and logo); upstream author
  credit and licence notices are retained.
- Nepali (नेपाली) language option.
- Optional size/color/custom product variants with per-variant stock.
- Exchange flow highlighted in the POS checkout sidebar.
- Global search across products, customers, invoices, suppliers and
  app sections.
- Low-end (2 GB RAM) deployment profile and one-click launchers
  (`NFS-POS.bat`, `start.sh`).
- Security and correctness fixes documented in `AUDIT_REPORTS/`
  (per-install updater token, opt-in update check, EAN-13 encoder,
  cashier cost-price hiding).

The original copyright notices remain in the source files. A commercial
licence for the upstream project is described in `COMMERCIAL-LICENSE.md`.
