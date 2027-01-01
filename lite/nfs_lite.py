#!/usr/bin/env python3
"""NFS POS Lite - 32-bit / antiX / 2GB edition.

Python 3 standard library ONLY (no Docker, no Node, no pip packages):
http.server + sqlite3. Runs on antiX 26 386-full (python3 preinstalled
or `apt install python3`), Windows 7 with Python 3.8, or any old PC.

Core shop work: billing (keyboard/Enter, barcode), inventory, customers
+ udharo (due), expenses, day reports, Nepal payments
(Cash/Card/eSewa/FonePay/QR/Split), PAN/VAT bill format with BS date and
fiscal-year sequential bill numbers.

Honest scope: PAN/VAT format follows the IRD-prescribed fields only.
This is NOT IRD-approved/listed software and CBMS is not connected.
Part of NFS POS (based on NodeDR POS by Raktim Ranjit, AGPL-3.0).
"""
import argparse
import csv
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
from datetime import date, datetime, timedelta
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

APP = "NFS POS Lite"
PAYMENT_METHODS = ("CASH", "CARD", "ESEWA", "FONEPAY", "QR", "SPLIT")
PAN_RE = re.compile(r"^[0-9]{9}$")

# --- BS calendar (same table as backend/src/lib/nepalBilling.js) ----------
BS_MONTHS = ["Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin",
             "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"]
_P_A = [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30]
_P_B = [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30]
_P_LEAP = [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31]
_BS_OVERRIDES = {2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
                 2079: _P_A, 2080: _P_B, 2081: _P_LEAP, 2082: _P_A, 2083: _P_A,
                 2084: [31, 31, 32, 31, 31, 30, 30, 30, 29, 30, 30, 30],
                 2085: [31, 32, 31, 32, 30, 31, 30, 30, 29, 30, 30, 30],
                 2086: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30],
                 2088: _P_LEAP}
_ANCHOR = date(1943, 4, 14)  # 1 Baisakh 2000 BS


def _bs_lengths(year):
    if year in _BS_OVERRIDES:
        return _BS_OVERRIDES[year]
    r = year % 4
    return _P_LEAP if r == 1 else (_P_B if r == 0 else _P_A)


def ad_to_bs(d):
    if isinstance(d, datetime):
        d = d.date()
    offset = (d - _ANCHOR).days
    if offset < 0:
        return None
    year = 2000
    while True:
        yd = sum(_bs_lengths(year))
        if offset < yd:
            break
        offset -= yd
        year += 1
        if year > 2100:
            return None
    months = _bs_lengths(year)
    month = 0
    while offset >= months[month]:
        offset -= months[month]
        month += 1
    return {"year": year, "month": month + 1, "day": offset + 1}


def bs_long(d):
    bs = ad_to_bs(d)
    return "%d %s %d BS" % (bs["day"], BS_MONTHS[bs["month"] - 1], bs["year"]) if bs else ""


def fiscal_year_label(d):
    bs = ad_to_bs(d)
    if not bs:
        return ""
    start = bs["year"] if bs["month"] >= 4 else bs["year"] - 1
    return "%d/%02d" % (start, (start + 1) % 100)


def is_valid_pan(v):
    return bool(PAN_RE.match(str(v or "").strip()))


def money(v):
    return round(float(v or 0) + 1e-9, 2)


# --- Database ---------------------------------------------------------------
SCHEMA = """
CREATE TABLE IF NOT EXISTS lite_users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin');
CREATE TABLE IF NOT EXISTS lite_settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS lite_products(
  id INTEGER PRIMARY KEY, nfs_code TEXT UNIQUE, barcode TEXT UNIQUE,
  name TEXT NOT NULL, category TEXT, purchase_price REAL NOT NULL DEFAULT 0,
  selling_price REAL NOT NULL DEFAULT 0, stock REAL NOT NULL DEFAULT 0,
  unit TEXT DEFAULT 'PCS', low_stock REAL NOT NULL DEFAULT 5,
  supplier TEXT, created_at TEXT, updated_at TEXT);
CREATE INDEX IF NOT EXISTS idx_lite_prod_name ON lite_products(name);
CREATE TABLE IF NOT EXISTS lite_customers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT UNIQUE,
  address TEXT, pan_number TEXT, total_due REAL NOT NULL DEFAULT 0,
  total_spent REAL NOT NULL DEFAULT 0, visits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT);
CREATE TABLE IF NOT EXISTS lite_invoices(
  id INTEGER PRIMARY KEY, bill_number TEXT UNIQUE NOT NULL,
  fiscal_year TEXT, bill_seq INTEGER, customer_id INTEGER,
  customer_name TEXT DEFAULT 'Walk-in Customer', customer_phone TEXT,
  customer_pan TEXT, subtotal REAL NOT NULL, discount_amount REAL NOT NULL DEFAULT 0,
  vat_amount REAL NOT NULL DEFAULT 0, total REAL NOT NULL,
  amount_paid REAL NOT NULL DEFAULT 0, change_due REAL NOT NULL DEFAULT 0,
  due_amount REAL NOT NULL DEFAULT 0, payment_method TEXT NOT NULL DEFAULT 'CASH',
  seller_pan TEXT, is_vat INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'COMPLETED', note TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_lite_inv_created ON lite_invoices(created_at);
CREATE TABLE IF NOT EXISTS lite_items(
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL, product_id INTEGER,
  name TEXT NOT NULL, barcode TEXT, qty REAL NOT NULL, price REAL NOT NULL,
  cost REAL NOT NULL DEFAULT 0, line_total REAL NOT NULL);
CREATE TABLE IF NOT EXISTS lite_payments(
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL,
  method TEXT NOT NULL, amount REAL NOT NULL);
CREATE TABLE IF NOT EXISTS lite_expenses(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, amount REAL NOT NULL,
  note TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lite_due_payments(
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'CASH', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lite_counter(
  fiscal_year TEXT PRIMARY KEY, next_seq INTEGER NOT NULL DEFAULT 1);
"""

DEFAULT_SETTINGS = {
    "shop_name": "Nischal Fancy Store", "address": "", "phone": "",
    "pan_number": "", "vat_registered": "0", "bill_prefix": "",
    "receipt_footer": "Thank You! Visit Again.",
    "esewa_id": "", "fonepay_id": "", "qr_id": "",
    "allow_negative_stock": "0",
}


class Store:
    def __init__(self, db_path):
        self.db_path = db_path
        self.lock = threading.Lock()
        parent = os.path.dirname(os.path.abspath(db_path))
        os.makedirs(parent, exist_ok=True)
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(SCHEMA)
        for k, v in DEFAULT_SETTINGS.items():
            self.db.execute("INSERT OR IGNORE INTO lite_settings(key,value) VALUES(?,?)", (k, v))
        self.db.commit()

    def q(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.db.execute(sql, args).fetchall()]

    def one(self, sql, args=()):
        rows = self.q(sql, args)
        return rows[0] if rows else None

    def settings(self):
        return {r["key"]: r["value"] for r in self.q("SELECT key,value FROM lite_settings")}

    def set_settings(self, data):
        with self.lock:
            for k, v in data.items():
                if k in DEFAULT_SETTINGS:
                    self.db.execute(
                        "INSERT INTO lite_settings(key,value) VALUES(?,?) "
                        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        (k, str(v)))
            self.db.commit()
        return self.settings()

    # -- auth
    def has_user(self):
        return self.one("SELECT id FROM lite_users LIMIT 1") is not None

    def create_user(self, name, password):
        salt = secrets.token_hex(16)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 120000)
        with self.lock:
            self.db.execute("INSERT INTO lite_users(name,pass_hash) VALUES(?,?)",
                            (name, salt + "$" + digest.hex()))
            self.db.commit()

    def check_password(self, name, password):
        row = self.one("SELECT * FROM lite_users WHERE name=?", (name,))
        if not row:
            return False
        salt, _, expected = row["pass_hash"].partition("$")
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 120000)
        return hmac.compare_digest(digest.hex(), expected)

    # -- products / customers
    def save_product(self, d):
        now = datetime.now().isoformat(timespec="seconds")
        fields = ("nfs_code", "barcode", "name", "category", "purchase_price",
                  "selling_price", "stock", "unit", "low_stock", "supplier")
        defaults = {"purchase_price": 0, "selling_price": 0, "stock": 0,
                    "low_stock": 5, "unit": "PCS"}
        vals = [d.get(f) if d.get(f) is not None else defaults.get(f) for f in fields]
        if not str(d.get("name") or "").strip():
            raise ValueError("Product name chahinchha")
        with self.lock:
            if d.get("id"):
                self.db.execute(
                    "UPDATE lite_products SET %s,updated_at=? WHERE id=?" %
                    ",".join(f + "=?" for f in fields), vals + [now, d["id"]])
                pid = d["id"]
            else:
                cur = self.db.execute(
                    "INSERT INTO lite_products(%s,created_at,updated_at) VALUES(%s,?,?)" %
                    (",".join(fields), ",".join("?" * len(fields))), vals + [now, now])
                pid = cur.lastrowid
                if not d.get("nfs_code"):
                    self.db.execute("UPDATE lite_products SET nfs_code=? WHERE id=?",
                                    ("NFS-%03d" % pid, pid))
            self.db.commit()
        return self.one("SELECT * FROM lite_products WHERE id=?", (pid,))

    def save_customer(self, d):
        if not str(d.get("name") or "").strip():
            raise ValueError("Customer name chahinchha")
        now = datetime.now().isoformat(timespec="seconds")
        with self.lock:
            if d.get("id"):
                self.db.execute(
                    "UPDATE lite_customers SET name=?,phone=?,address=?,pan_number=? WHERE id=?",
                    (d["name"], d.get("phone") or None, d.get("address"),
                     d.get("pan_number"), d["id"]))
                cid = d["id"]
            else:
                cur = self.db.execute(
                    "INSERT INTO lite_customers(name,phone,address,pan_number,created_at) "
                    "VALUES(?,?,?,?,?)",
                    (d["name"], d.get("phone") or None, d.get("address"),
                     d.get("pan_number"), now))
                cid = cur.lastrowid
            self.db.commit()
        return self.one("SELECT * FROM lite_customers WHERE id=?", (cid,))

    # -- checkout (one transaction: bill + stock + due)
    def checkout(self, d):
        items = d.get("items") or []
        if not items:
            raise ValueError("Cart empty chha")
        method = str(d.get("payment_method") or "CASH").upper()
        if method not in PAYMENT_METHODS:
            raise ValueError("Payment method mildaina: %s (Nepal matra: %s)"
                             % (method, "/".join(PAYMENT_METHODS)))
        settings = self.settings()
        now = datetime.now()
        with self.lock:
            cur = self.db.cursor()
            try:
                cur.execute("BEGIN IMMEDIATE")
                lines, subtotal = [], 0.0
                for it in items:
                    p = cur.execute("SELECT * FROM lite_products WHERE id=?",
                                    (it.get("product_id"),)).fetchone()
                    if p is None:
                        raise ValueError("Product bhettiyena: %s" % it.get("product_id"))
                    qty = float(it.get("qty") or 0)
                    if qty <= 0:
                        raise ValueError("Qty 0 bhanda thulo hunuparchha")
                    if settings.get("allow_negative_stock") != "1" and p["stock"] < qty:
                        raise ValueError("Stock pugena: %s (baki %s)" % (p["name"], p["stock"]))
                    price = money(it.get("price", p["selling_price"]))
                    line = money(price * qty)
                    subtotal = money(subtotal + line)
                    lines.append((p, qty, price, line))
                discount = money(d.get("discount_amount") or 0)
                if discount < 0 or discount > subtotal:
                    raise ValueError("Discount mildaina")
                total = money(subtotal - discount)
                is_vat = settings.get("vat_registered") == "1"
                # Retail price is VAT-inclusive; breakup only for the bill.
                vat = money(total - total / 1.13) if is_vat else 0.0
                payments = d.get("payments") or []
                if method == "SPLIT":
                    pays = [(str(p.get("method", "")).upper(), money(p.get("amount")))
                            for p in payments]
                    if not pays or any(m not in PAYMENT_METHODS[:-1] or a <= 0 for m, a in pays):
                        raise ValueError("Split payment mildaina")
                    paid = money(sum(a for _, a in pays))
                else:
                    paid = money(d.get("amount_paid", total))
                    pays = [(method, min(paid, total))] if paid > 0 else []
                if paid < 0:
                    raise ValueError("Paid amount mildaina")
                due = money(max(0.0, total - paid))
                change = money(max(0.0, paid - total))
                customer_id = d.get("customer_id")
                if due > 0 and not customer_id:
                    raise ValueError("Udharo ko lagi customer chhanau")
                fy = fiscal_year_label(now)
                row = cur.execute("SELECT next_seq FROM lite_counter WHERE fiscal_year=?",
                                  (fy,)).fetchone()
                seq = row[0] if row else 1
                cur.execute("INSERT INTO lite_counter(fiscal_year,next_seq) VALUES(?,?) "
                            "ON CONFLICT(fiscal_year) DO UPDATE SET next_seq=excluded.next_seq",
                            (fy, seq + 1))
                prefix = (settings.get("bill_prefix") or "").strip()
                bill_no = "%s%s-%04d" % ((prefix + "-") if prefix else "", fy, seq)
                cust = None
                if customer_id:
                    cust = cur.execute("SELECT * FROM lite_customers WHERE id=?",
                                       (customer_id,)).fetchone()
                    if cust is None:
                        raise ValueError("Customer bhettiyena")
                cur.execute(
                    "INSERT INTO lite_invoices(bill_number,fiscal_year,bill_seq,customer_id,"
                    "customer_name,customer_phone,customer_pan,subtotal,discount_amount,"
                    "vat_amount,total,amount_paid,change_due,due_amount,payment_method,"
                    "seller_pan,is_vat,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (bill_no, fy, seq, customer_id,
                     (cust["name"] if cust else d.get("customer_name") or "Walk-in Customer"),
                     (cust["phone"] if cust else d.get("customer_phone")),
                     (cust["pan_number"] if cust else d.get("customer_pan")),
                     subtotal, discount, vat, total, paid, change, due, method,
                     settings.get("pan_number") or None, 1 if is_vat else 0,
                     d.get("note"), now.isoformat(timespec="seconds")))
                inv_id = cur.lastrowid
                for p, qty, price, line in lines:
                    cur.execute("INSERT INTO lite_items(invoice_id,product_id,name,barcode,"
                                "qty,price,cost,line_total) VALUES(?,?,?,?,?,?,?,?)",
                                (inv_id, p["id"], p["name"], p["barcode"], qty, price,
                                 p["purchase_price"], line))
                    cur.execute("UPDATE lite_products SET stock=stock-?,updated_at=? WHERE id=?",
                                (qty, now.isoformat(timespec="seconds"), p["id"]))
                for m, a in pays:
                    if a > 0:
                        cur.execute("INSERT INTO lite_payments(invoice_id,method,amount) "
                                    "VALUES(?,?,?)", (inv_id, m, a))
                if cust:
                    cur.execute("UPDATE lite_customers SET total_due=total_due+?,"
                                "total_spent=total_spent+?,visits=visits+1 WHERE id=?",
                                (due, total, customer_id))
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise
        return self.invoice(inv_id)

    def invoice(self, inv_id):
        inv = self.one("SELECT * FROM lite_invoices WHERE id=?", (inv_id,))
        if inv:
            inv["items"] = self.q("SELECT * FROM lite_items WHERE invoice_id=?", (inv_id,))
            inv["payments"] = self.q("SELECT * FROM lite_payments WHERE invoice_id=?", (inv_id,))
            inv["bs_date"] = bs_long(datetime.fromisoformat(inv["created_at"]))
        return inv

    def report(self, day_from, day_to):
        rng = (day_from + "T00:00:00", day_to + "T23:59:59")
        sales = self.one(
            "SELECT COUNT(*) bills, COALESCE(SUM(total),0) total, "
            "COALESCE(SUM(discount_amount),0) discount, COALESCE(SUM(vat_amount),0) vat, "
            "COALESCE(SUM(due_amount),0) due FROM lite_invoices "
            "WHERE status='COMPLETED' AND created_at BETWEEN ? AND ?", rng)
        profit = self.one(
            "SELECT COALESCE(SUM((i.price-i.cost)*i.qty),0) gross FROM lite_items i "
            "JOIN lite_invoices v ON v.id=i.invoice_id "
            "WHERE v.status='COMPLETED' AND v.created_at BETWEEN ? AND ?", rng)
        pays = self.q(
            "SELECT p.method, SUM(p.amount) amount FROM lite_payments p "
            "JOIN lite_invoices v ON v.id=p.invoice_id "
            "WHERE v.status='COMPLETED' AND v.created_at BETWEEN ? AND ? GROUP BY p.method", rng)
        expenses = self.one(
            "SELECT COALESCE(SUM(amount),0) total FROM lite_expenses "
            "WHERE created_at BETWEEN ? AND ?", rng)
        top = self.q(
            "SELECT i.name, SUM(i.qty) qty, SUM(i.line_total) amount FROM lite_items i "
            "JOIN lite_invoices v ON v.id=i.invoice_id "
            "WHERE v.status='COMPLETED' AND v.created_at BETWEEN ? AND ? "
            "GROUP BY i.name ORDER BY amount DESC LIMIT 10", rng)
        low = self.q("SELECT * FROM lite_products WHERE stock<=low_stock ORDER BY stock LIMIT 50")
        return {"from": day_from, "to": day_to, "sales": sales,
                "gross_profit": money(profit["gross"]), "payments": pays,
                "expenses": money(expenses["total"]), "top_products": top,
                "low_stock": low,
                "net_approx": money(profit["gross"] - expenses["total"])}


def import_pos_db(store, path):
    """Import Product/Customer/ShopSettings from a full NFS POS pos.db.

    Read-only on the source; skips rows whose barcode/phone already exist.
    Returns counts. Raises ValueError if the file has none of those tables.
    """
    if not os.path.isfile(path):
        raise ValueError("File bhettiyena: %s" % path)
    src = sqlite3.connect("file:%s?mode=ro" % path, uri=True)
    src.row_factory = sqlite3.Row
    tables = {r[0] for r in src.execute(
        "SELECT name FROM sqlite_master WHERE type='table'")}
    if not ({"Product", "Customer", "ShopSettings"} & tables):
        src.close()
        raise ValueError("Yo full NFS POS ko pos.db jasto chhaina (Product/Customer table chhaina)")
    counts = {"products": 0, "customers": 0, "settings": 0, "skipped": 0}
    now = datetime.now().isoformat(timespec="seconds")

    def cols(table):
        return {r[1] for r in src.execute("PRAGMA table_info(%s)" % table)}

    with store.lock:
        if "Product" in tables:
            c = cols("Product")
            for r in src.execute("SELECT * FROM Product"):
                r = dict(r)
                barcode = r.get("barcode") or None
                if barcode and store.db.execute(
                        "SELECT id FROM lite_products WHERE barcode=?", (barcode,)).fetchone():
                    counts["skipped"] += 1
                    continue
                nfs_code = r.get("nfsCode") if "nfsCode" in c else None
                if nfs_code and store.db.execute(
                        "SELECT id FROM lite_products WHERE nfs_code=?", (nfs_code,)).fetchone():
                    nfs_code = None  # keep product, drop colliding code
                store.db.execute(
                    "INSERT INTO lite_products(nfs_code,barcode,name,category,purchase_price,"
                    "selling_price,stock,unit,low_stock,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                    (nfs_code, barcode,
                     r.get("name") or "Unnamed", r.get("category"),
                     r.get("purchasePrice") or 0, r.get("sellingPrice") or 0,
                     r.get("stock") or 0, r.get("unit") or "PCS",
                     r.get("lowStockThreshold") or 5, now, now))
                counts["products"] += 1
        if "Customer" in tables:
            for r in src.execute("SELECT * FROM Customer"):
                r = dict(r)
                phone = r.get("phone") or None
                if phone and store.db.execute(
                        "SELECT id FROM lite_customers WHERE phone=?", (phone,)).fetchone():
                    counts["skipped"] += 1
                    continue
                store.db.execute(
                    "INSERT INTO lite_customers(name,phone,address,pan_number,total_due,"
                    "total_spent,visits,created_at) VALUES(?,?,?,?,?,?,?,?)",
                    (r.get("name") or "Customer", phone, r.get("address"),
                     r.get("panNumber"), r.get("totalDue") or 0,
                     r.get("totalSpent") or 0, r.get("visits") or 0, now))
                counts["customers"] += 1
        if "ShopSettings" in tables:
            row = src.execute("SELECT * FROM ShopSettings LIMIT 1").fetchone()
            if row:
                r = dict(row)
                mapping = {"shop_name": r.get("shopName"), "phone": r.get("phone"),
                           "pan_number": r.get("panNumber"),
                           "vat_registered": "1" if r.get("vatRegistered") else "0",
                           "bill_prefix": r.get("billPrefix") or "",
                           "esewa_id": r.get("esewaAccountId") or "",
                           "fonepay_id": r.get("fonepayAccountId") or "",
                           "qr_id": r.get("qrAccountId") or ""}
                addr = ", ".join(x for x in [r.get("address1"), r.get("city")] if x)
                if addr:
                    mapping["address"] = addr
                for k, v in mapping.items():
                    if v not in (None, ""):
                        store.db.execute(
                            "INSERT INTO lite_settings(key,value) VALUES(?,?) "
                            "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (k, str(v)))
                        counts["settings"] += 1
        store.db.commit()
    src.close()
    return counts


# --- Web UI (single page, no external assets: works offline, tiny RAM) -----
HTML = r"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NFS POS Lite</title><style>
*{box-sizing:border-box}body{font-family:sans-serif;margin:0;background:#f4f6f8;color:#111}
header{background:#123c2b;color:#fff;padding:10px 14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}
header b{font-size:19px}nav button{margin:2px;padding:8px 13px;border:0;border-radius:6px;cursor:pointer}
nav button.on{background:#ffc107}main{padding:14px;max-width:1180px;margin:auto}
.card{background:#fff;border-radius:8px;padding:14px;margin-bottom:14px;box-shadow:0 1px 3px #0002}
input,select{padding:9px;border:1px solid #bbb;border-radius:6px;margin:3px;font-size:15px}
button.act{background:#177245;color:#fff;border:0;padding:10px 16px;border-radius:6px;cursor:pointer;font-size:15px}
button.plain{padding:8px 12px;border:1px solid #bbb;background:#fff;border-radius:6px;cursor:pointer}
table{width:100%;border-collapse:collapse}td,th{padding:7px;border-bottom:1px solid #e3e3e3;text-align:left}
.grid{display:grid;grid-template-columns:1.6fr 1fr;gap:14px}@media(max-width:800px){.grid{grid-template-columns:1fr}}
.big{font-size:24px;font-weight:bold}.warn{background:#fff3cd;padding:10px;border-radius:6px}
.err{color:#b00020}.ok{color:#177245}.hide{display:none}kbd{background:#eee;padding:1px 6px;border-radius:4px}
@media print{body>*{display:none}#bill{display:block!important}}
#bill{display:none;width:80mm;font-family:monospace;font-size:13px;color:#000}
#bill table td,#bill table th{border:0;padding:2px}.c{text-align:center}.r{text-align:right}
</style></head><body>
<header><b>NFS POS Lite</b><span id="shop"></span>
<nav id="tabs" class="hide">
<button data-t="pos" class="on">Billing</button><button data-t="inv">Inventory</button>
<button data-t="cust">Customers</button><button data-t="rep">Reports</button>
<button data-t="set">Settings</button><button id="logout">Logout</button></nav></header>
<main>
<section id="auth" class="card">
<h2 id="authTitle">Login</h2><p id="authMsg"></p>
<input id="uName" value="admin" aria-label="User"><input id="uPass" type="password" placeholder="Password" aria-label="Password">
<button class="act" id="authBtn">Login</button>
<p>First time: password set gara, tyahi login password huncha.</p></section>

<section id="pos" class="hide"><div class="grid"><div class="card">
<h2>Billing</h2>
<input id="search" size="34" placeholder="Barcode / name lekhera Enter" autofocus>
<div id="results"></div>
<table><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th><th></th></tr></thead>
<tbody id="cart"></tbody></table>
<p><kbd>Enter</kbd> = item add &nbsp; <kbd>F2</kbd> = search &nbsp; <kbd>F9</kbd> = payment</p>
</div><div class="card"><h2>Payment</h2>
<label>Customer <select id="custSel"><option value="">Walk-in</option></select></label><br>
<label>Discount Rs. <input id="discount" type="number" value="0" min="0" style="width:110px"></label>
<p class="big">Total: Rs. <span id="total">0</span></p>
<label>Method <select id="method"><option>CASH</option><option>CARD</option>
<option>ESEWA</option><option>FONEPAY</option><option>QR</option><option>SPLIT</option></select></label>
<div id="payId" class="warn hide"></div>
<div id="splitBox" class="hide">
Cash <input id="spCash" type="number" value="0" style="width:100px">
eSewa <input id="spEsewa" type="number" value="0" style="width:100px">
FonePay <input id="spFone" type="number" value="0" style="width:100px"></div>
<label>Paid Rs. <input id="paid" type="number" style="width:130px"></label>
<p>Change: Rs. <b id="change">0</b> &nbsp; Udharo: Rs. <b id="due">0</b></p>
<button class="act" id="checkout">Bill gara + Print (F9 pachhi Enter)</button>
<p id="posMsg"></p></div></div></section>

<section id="inv" class="hide"><div class="card"><h2>Inventory</h2>
<input id="invSearch" placeholder="Search name/barcode"><button class="plain" id="invCsv">CSV download</button>
<table><thead><tr><th>Code</th><th>Name</th><th>Barcode</th><th>Cost</th><th>Price</th><th>Stock</th><th></th></tr></thead>
<tbody id="invBody"></tbody></table></div>
<div class="card"><h3>Add / Edit product</h3><input type="hidden" id="pId">
<input id="pName" placeholder="Name*"><input id="pBarcode" placeholder="Barcode">
<input id="pCat" placeholder="Category"><input id="pCost" type="number" placeholder="Cost">
<input id="pPrice" type="number" placeholder="Selling price"><input id="pStock" type="number" placeholder="Stock">
<input id="pUnit" placeholder="Unit" value="PCS" size="6">
<button class="act" id="pSave">Save</button><button class="plain" id="pClear">Clear</button>
<p id="invMsg"></p></div></section>

<section id="cust" class="hide"><div class="card"><h2>Customers / Udharo</h2>
<table><thead><tr><th>Name</th><th>Phone</th><th>PAN</th><th>Due Rs.</th><th>Spent</th><th>Due tirne</th></tr></thead>
<tbody id="custBody"></tbody></table></div>
<div class="card"><h3>Add customer</h3>
<input id="cName" placeholder="Name*"><input id="cPhone" placeholder="Phone">
<input id="cAddr" placeholder="Address"><input id="cPan" placeholder="PAN 9 digit" maxlength="9">
<button class="act" id="cSave">Save</button><p id="custMsg"></p></div></section>

<section id="rep" class="hide"><div class="card"><h2>Reports</h2>
From <input id="rFrom" type="date"> To <input id="rTo" type="date">
<button class="act" id="rGo">Herne</button> <button class="plain" id="salesCsv">Sales CSV</button>
<div id="repOut"></div></div>
<div class="card"><h3>Expense add</h3><input id="eTitle" placeholder="Ke kharcha">
<input id="eAmt" type="number" placeholder="Rs."><button class="act" id="eSave">Save</button>
<p id="expMsg"></p></div></section>

<section id="set" class="hide"><div class="card"><h2>Settings</h2>
<div id="setForm"></div><button class="act" id="setSave">Save settings</button>
<p id="setMsg"></p>
<p class="warn">PAN/VAT bill format IRD-prescribed field jasto matra ho.
Yo software IRD-approved hoina, CBMS connected chhaina.</p>
<p><a href="/api/backup">Database backup download</a> (pendrive ma rakha)</p>
</div></section>
</main><div id="bill"></div>
<script>
const $=id=>document.getElementById(id);let cart=[],products=[],customers=[],settings={},setup=false;
async function api(p,m,b){const r=await fetch(p,{method:m||'GET',headers:{'Content-Type':'application/json'},
body:b?JSON.stringify(b):undefined});const d=await r.json().catch(()=>({}));
if(!r.ok)throw new Error(d.error||r.status);return d}
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function boot(){const s=await api('/api/state');setup=s.needs_setup;settings=s.settings;
$('shop').textContent=settings.shop_name||'';
if(s.logged_in){showApp()}else{$('authTitle').textContent=setup?'First setup: admin password set gara':'Login';
$('authBtn').textContent=setup?'Set password + Login':'Login'}}
async function showApp(){$('auth').classList.add('hide');$('tabs').classList.remove('hide');
$('pos').classList.remove('hide');await refresh();$('search').focus()}
async function refresh(){products=await api('/api/products');customers=await api('/api/customers');
settings=await api('/api/settings');$('shop').textContent=settings.shop_name||'';
$('custSel').innerHTML='<option value="">Walk-in</option>'+customers.map(c=>
`<option value="${c.id}">${esc(c.name)} ${esc(c.phone||'')} (due ${c.total_due})</option>`).join('');
renderInv();renderCust();renderSettings();renderCart()}
$('authBtn').onclick=async()=>{try{await api(setup?'/api/setup':'/api/login','POST',
{name:$('uName').value,password:$('uPass').value});showApp()}
catch(e){$('authMsg').innerHTML='<span class=err>'+esc(e.message)+'</span>'}};
$('uPass').addEventListener('keydown',e=>{if(e.key==='Enter')$('authBtn').click()});
$('logout').onclick=async()=>{await api('/api/logout','POST',{});location.reload()};
document.querySelectorAll('#tabs button[data-t]').forEach(b=>b.onclick=()=>{
document.querySelectorAll('#tabs button').forEach(x=>x.classList.remove('on'));b.classList.add('on');
['pos','inv','cust','rep','set'].forEach(t=>$(t).classList.toggle('hide',t!==b.dataset.t));
if(b.dataset.t==='pos')$('search').focus()});
function addToCart(p){const f=cart.find(x=>x.product_id===p.id);
if(f)f.qty+=1;else cart.push({product_id:p.id,name:p.name,price:p.selling_price,qty:1});
renderCart();$('search').value='';$('results').innerHTML='';$('search').focus()}
function renderCart(){$('cart').innerHTML=cart.map((x,i)=>`<tr><td>${esc(x.name)}</td>
<td><input type=number value="${x.qty}" min="0" step="any" style="width:70px" onchange="cart[${i}].qty=+this.value;renderCart()"></td>
<td>${x.price}</td><td>${(x.qty*x.price).toFixed(2)}</td>
<td><button class=plain onclick="cart.splice(${i},1);renderCart()">X</button></td></tr>`).join('');
const sub=cart.reduce((a,x)=>a+x.qty*x.price,0),tot=Math.max(0,sub-(+$('discount').value||0));
$('total').textContent=tot.toFixed(2);
const paid=+$('paid').value||0;$('change').textContent=Math.max(0,paid-tot).toFixed(2);
$('due').textContent=Math.max(0,tot-paid).toFixed(2);
const m=$('method').value,id={ESEWA:settings.esewa_id,FONEPAY:settings.fonepay_id,QR:settings.qr_id}[m];
$('payId').classList.toggle('hide',!id);if(id)$('payId').textContent=m+' ID: '+id+' — paisa aayeko confirm garera matra bill gara';
$('splitBox').classList.toggle('hide',m!=='SPLIT')}
['discount','paid','method'].forEach(id=>$(id).addEventListener('input',renderCart));
$('search').addEventListener('keydown',async e=>{if(e.key!=='Enter')return;e.preventDefault();
const q=$('search').value.trim();if(!q)return;
const exact=products.find(p=>p.barcode===q||p.nfs_code===q);
if(exact)return addToCart(exact);
const hits=products.filter(p=>p.name.toLowerCase().includes(q.toLowerCase()));
if(hits.length===1)return addToCart(hits[0]);
$('results').innerHTML=hits.length?hits.map(p=>`<button class=plain onclick='addToCart(${JSON.stringify(p).replace(/'/g,"\\'")})'>${esc(p.name)} Rs.${p.selling_price} (stock ${p.stock})</button>`).join(' ')
:'<span class=err>Product bhettiyena. Inventory ma add gara.</span>'});
document.addEventListener('keydown',e=>{if(e.key==='F2'){e.preventDefault();$('search').focus()}
if(e.key==='F9'){e.preventDefault();if(!$('paid').value)$('paid').value=$('total').textContent;$('paid').focus();$('paid').select()}});
$('paid').addEventListener('keydown',e=>{if(e.key==='Enter')$('checkout').click()});
$('checkout').onclick=async()=>{try{const m=$('method').value;
const body={items:cart,discount_amount:+$('discount').value||0,payment_method:m,
amount_paid:+$('paid').value||0,customer_id:$('custSel').value?+$('custSel').value:null,
payments:m==='SPLIT'?[{method:'CASH',amount:+$('spCash').value||0},
{method:'ESEWA',amount:+$('spEsewa').value||0},{method:'FONEPAY',amount:+$('spFone').value||0}]
.filter(p=>p.amount>0):[]};
const inv=await api('/api/checkout','POST',body);
$('posMsg').innerHTML='<span class=ok>Bill '+esc(inv.bill_number)+' bhayo. Change Rs.'+inv.change_due+'</span>';
printBill(inv);cart=[];$('discount').value=0;$('paid').value='';await refresh()}
catch(e){$('posMsg').innerHTML='<span class=err>'+esc(e.message)+'</span>'}};
function printBill(v){const s=settings;$('bill').innerHTML=
`<div class=c><b>${esc(s.shop_name)}</b><br>${esc(s.address||'')}<br>${esc(s.phone||'')}<br>
${v.is_vat?'TAX INVOICE / कर बीजक':'INVOICE / बीजक'}<br>
${v.seller_pan?(v.is_vat?'VAT':'PAN')+' No: '+esc(v.seller_pan):''}</div>
Bill: ${esc(v.bill_number)}<br>Date: ${esc(v.created_at.slice(0,10))} (${esc(v.bs_date)})<br>
Customer: ${esc(v.customer_name)} ${v.customer_pan?'PAN '+esc(v.customer_pan):''}
<table><tr><th>Item</th><th>Qty</th><th>Rate</th><th class=r>Amt</th></tr>
${v.items.map(i=>`<tr><td>${esc(i.name)}</td><td>${i.qty}</td><td>${i.price}</td><td class=r>${i.line_total}</td></tr>`).join('')}
</table><hr>Subtotal: Rs.${v.subtotal}<br>Discount: Rs.${v.discount_amount}<br>
${v.is_vat?'VAT 13% (included): Rs.'+v.vat_amount+'<br>':''}
<b>Total: Rs.${v.total}</b><br>Paid (${esc(v.payment_method)}): Rs.${v.amount_paid}<br>
Change: Rs.${v.change_due}${v.due_amount?'<br>Udharo baki: Rs.'+v.due_amount:''}
<div class=c>${esc(s.receipt_footer||'')}</div>`;window.print()}
function renderInv(){const q=($('invSearch').value||'').toLowerCase();
$('invBody').innerHTML=products.filter(p=>!q||p.name.toLowerCase().includes(q)||(p.barcode||'').includes(q))
.map(p=>`<tr><td>${esc(p.nfs_code||'')}</td><td>${esc(p.name)}</td><td>${esc(p.barcode||'')}</td>
<td>${p.purchase_price}</td><td>${p.selling_price}</td><td>${p.stock<=p.low_stock?'<b class=err>'+p.stock+'</b>':p.stock}</td>
<td><button class=plain onclick="editP(${p.id})">Edit</button></td></tr>`).join('')}
$('invSearch').addEventListener('input',renderInv);
window.editP=id=>{const p=products.find(x=>x.id===id);$('pId').value=p.id;$('pName').value=p.name;
$('pBarcode').value=p.barcode||'';$('pCat').value=p.category||'';$('pCost').value=p.purchase_price;
$('pPrice').value=p.selling_price;$('pStock').value=p.stock;$('pUnit').value=p.unit||'PCS'};
$('pClear').onclick=()=>{['pId','pName','pBarcode','pCat','pCost','pPrice','pStock'].forEach(i=>$(i).value='')};
$('pSave').onclick=async()=>{try{await api('/api/products','POST',{id:$('pId').value?+$('pId').value:null,
name:$('pName').value,barcode:$('pBarcode').value||null,category:$('pCat').value,
purchase_price:+$('pCost').value||0,selling_price:+$('pPrice').value||0,
stock:+$('pStock').value||0,unit:$('pUnit').value||'PCS'});
$('invMsg').innerHTML='<span class=ok>Save bhayo</span>';$('pClear').click();await refresh()}
catch(e){$('invMsg').innerHTML='<span class=err>'+esc(e.message)+'</span>'}};
function renderCust(){$('custBody').innerHTML=customers.map(c=>`<tr><td>${esc(c.name)}</td>
<td>${esc(c.phone||'')}</td><td>${esc(c.pan_number||'')}</td><td>${c.total_due}</td><td>${c.total_spent}</td>
<td>${c.total_due>0?`<input type=number id="due${c.id}" style="width:90px" placeholder="Rs.">
<button class=plain onclick="payDue(${c.id})">Tiryo</button>`:''}</td></tr>`).join('')}
window.payDue=async id=>{try{await api('/api/due-pay','POST',{customer_id:id,amount:+$('due'+id).value||0,method:'CASH'});await refresh()}
catch(e){alert(e.message)}};
$('cSave').onclick=async()=>{try{await api('/api/customers','POST',{name:$('cName').value,
phone:$('cPhone').value,address:$('cAddr').value,pan_number:$('cPan').value});
$('custMsg').innerHTML='<span class=ok>Save bhayo</span>';await refresh()}
catch(e){$('custMsg').innerHTML='<span class=err>'+esc(e.message)+'</span>'}};
const today=new Date().toISOString().slice(0,10);$('rFrom').value=today;$('rTo').value=today;
$('rGo').onclick=async()=>{const r=await api(`/api/report?from=${$('rFrom').value}&to=${$('rTo').value}`);
$('repOut').innerHTML=`<p>Bills: <b>${r.sales.bills}</b> &nbsp; Sales: <b>Rs.${r.sales.total}</b>
&nbsp; Discount: Rs.${r.sales.discount} &nbsp; VAT: Rs.${r.sales.vat} &nbsp; Udharo: Rs.${r.sales.due}</p>
<p>Gross profit approx: Rs.${r.gross_profit} &nbsp; Expense: Rs.${r.expenses} &nbsp; Net approx: <b>Rs.${r.net_approx}</b></p>
<p>Payment: ${r.payments.map(p=>p.method+' Rs.'+p.amount).join(' | ')||'-'}</p>
<h4>Top products</h4>${r.top_products.map(p=>esc(p.name)+' x'+p.qty+' = Rs.'+p.amount).join('<br>')||'-'}
<h4>Low stock</h4>${r.low_stock.map(p=>esc(p.name)+' baki '+p.stock).join('<br>')||'Chhaina'}`};
$('eSave').onclick=async()=>{try{await api('/api/expenses','POST',{title:$('eTitle').value,amount:+$('eAmt').value||0});
$('expMsg').innerHTML='<span class=ok>Save bhayo</span>'}catch(e){$('expMsg').textContent=e.message}};
$('invCsv').onclick=()=>location='/api/export/products.csv';
$('salesCsv').onclick=()=>location=`/api/export/sales.csv?from=${$('rFrom').value}&to=${$('rTo').value}`;
const SETF=[['shop_name','Shop name'],['address','Address'],['phone','Phone'],
['pan_number','PAN (9 digit)'],['bill_prefix','Bill prefix'],['esewa_id','eSewa ID'],
['fonepay_id','FonePay ID'],['qr_id','Bank QR ID'],['receipt_footer','Bill footer']];
function renderSettings(){$('setForm').innerHTML=SETF.map(([k,l])=>
`<label>${l} <input id="s_${k}" value="${esc(settings[k]||'')}"></label><br>`).join('')+
`<label><input type=checkbox id="s_vat" ${settings.vat_registered==='1'?'checked':''}> VAT registered (13% breakup)</label><br>
<label><input type=checkbox id="s_neg" ${settings.allow_negative_stock==='1'?'checked':''}> Stock nabhai pani bill garna dine</label>`;
if(!settings.pan_number)$('setMsg').innerHTML='<span class=err>PAN save bhayeko chhaina — bill ma PAN dekhdaina. 9-digit PAN halera save gara.</span>'}
$('setSave').onclick=async()=>{const d={};SETF.forEach(([k])=>d[k]=$('s_'+k).value);
d.vat_registered=$('s_vat').checked?'1':'0';d.allow_negative_stock=$('s_neg').checked?'1':'0';
if(d.pan_number&&!/^[0-9]{9}$/.test(d.pan_number)){$('setMsg').textContent='PAN 9 digit hunuparchha';return}
settings=await api('/api/settings','POST',d);$('setMsg').innerHTML='<span class=ok>Save bhayo</span>';renderSettings();renderCart()};
boot();
</script></body></html>"""

SESSIONS = {}


def make_handler(store):
    class Handler(BaseHTTPRequestHandler):
        server_version = "NFSLite/1.0"

        def log_message(self, *args):
            pass

        def _send(self, code, body, ctype="application/json", extra=None):
            data = body if isinstance(body, bytes) else (
                json.dumps(body).encode() if ctype == "application/json"
                else str(body).encode())
            self.send_response(code)
            self.send_header("Content-Type", ctype + "; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n > 1_000_000:
                raise ValueError("Request dherai thulo")
            raw = self.rfile.read(n) if n else b"{}"
            return json.loads(raw or b"{}")

        def _authed(self):
            jar = cookies.SimpleCookie(self.headers.get("Cookie") or "")
            tok = jar["nfs_lite"].value if "nfs_lite" in jar else ""
            return tok in SESSIONS

        def _login_cookie(self):
            tok = secrets.token_urlsafe(32)
            SESSIONS[tok] = True
            return {"Set-Cookie": "nfs_lite=%s; HttpOnly; Path=/; SameSite=Lax" % tok}

        def do_GET(self):
            u = urlparse(self.path)
            qs = {k: v[0] for k, v in parse_qs(u.query).items()}
            try:
                if u.path == "/":
                    return self._send(200, HTML, "text/html")
                if u.path == "/api/state":
                    return self._send(200, {"needs_setup": not store.has_user(),
                                            "logged_in": self._authed(),
                                            "settings": store.settings()})
                if not self._authed():
                    return self._send(401, {"error": "Login gara"})
                if u.path == "/api/products":
                    return self._send(200, store.q(
                        "SELECT * FROM lite_products ORDER BY name LIMIT 5000"))
                if u.path == "/api/customers":
                    return self._send(200, store.q(
                        "SELECT * FROM lite_customers ORDER BY name LIMIT 5000"))
                if u.path == "/api/settings":
                    return self._send(200, store.settings())
                if u.path == "/api/invoices":
                    return self._send(200, store.q(
                        "SELECT * FROM lite_invoices ORDER BY id DESC LIMIT 200"))
                if u.path.startswith("/api/invoices/"):
                    inv = store.invoice(int(u.path.rsplit("/", 1)[1]))
                    return self._send(200 if inv else 404, inv or {"error": "Bill bhettiyena"})
                if u.path == "/api/report":
                    today = date.today().isoformat()
                    return self._send(200, store.report(qs.get("from", today),
                                                        qs.get("to", today)))
                if u.path == "/api/backup":
                    with store.lock:
                        store.db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                    with open(store.db_path, "rb") as fh:
                        data = fh.read()
                    return self._send(200, data, "application/octet-stream",
                                      {"Content-Disposition":
                                       'attachment; filename="nfs-lite-backup.db"'})
                if u.path in ("/api/export/products.csv", "/api/export/sales.csv"):
                    out = io.StringIO()
                    w = csv.writer(out)
                    if "products" in u.path:
                        rows = store.q("SELECT nfs_code,barcode,name,category,purchase_price,"
                                       "selling_price,stock,unit FROM lite_products ORDER BY name")
                    else:
                        today = date.today().isoformat()
                        rows = store.q(
                            "SELECT bill_number,created_at,customer_name,payment_method,"
                            "subtotal,discount_amount,vat_amount,total,due_amount "
                            "FROM lite_invoices WHERE created_at BETWEEN ? AND ? ORDER BY id",
                            (qs.get("from", today) + "T00:00:00",
                             qs.get("to", today) + "T23:59:59"))
                    if rows:
                        w.writerow(rows[0].keys())
                        for r in rows:
                            w.writerow(r.values())
                    return self._send(200, out.getvalue(), "text/csv",
                                      {"Content-Disposition": "attachment; filename=export.csv"})
                return self._send(404, {"error": "Not found"})
            except Exception as exc:  # keep till alive, show plain error
                return self._send(400, {"error": str(exc)})

        def do_POST(self):
            u = urlparse(self.path)
            try:
                d = self._body()
                if u.path == "/api/setup":
                    if store.has_user():
                        return self._send(400, {"error": "Setup bhaisakyo, login gara"})
                    if len(str(d.get("password") or "")) < 4:
                        return self._send(400, {"error": "Password kamtima 4 character"})
                    store.create_user(d.get("name") or "admin", d["password"])
                    return self._send(200, {"ok": True}, extra=self._login_cookie())
                if u.path == "/api/login":
                    if not store.check_password(d.get("name") or "admin",
                                                d.get("password") or ""):
                        return self._send(401, {"error": "Password milena"})
                    return self._send(200, {"ok": True}, extra=self._login_cookie())
                if not self._authed():
                    return self._send(401, {"error": "Login gara"})
                if u.path == "/api/logout":
                    jar = cookies.SimpleCookie(self.headers.get("Cookie") or "")
                    if "nfs_lite" in jar:
                        SESSIONS.pop(jar["nfs_lite"].value, None)
                    return self._send(200, {"ok": True})
                if u.path == "/api/products":
                    return self._send(200, store.save_product(d))
                if u.path == "/api/customers":
                    if d.get("pan_number") and not is_valid_pan(d["pan_number"]):
                        return self._send(400, {"error": "Customer PAN 9 digit hunuparchha"})
                    return self._send(200, store.save_customer(d))
                if u.path == "/api/checkout":
                    return self._send(200, store.checkout(d))
                if u.path == "/api/settings":
                    if d.get("pan_number") and not is_valid_pan(d["pan_number"]):
                        return self._send(400, {"error": "PAN 9 digit hunuparchha"})
                    return self._send(200, store.set_settings(d))
                if u.path == "/api/expenses":
                    amount = money(d.get("amount"))
                    if not str(d.get("title") or "").strip() or amount <= 0:
                        return self._send(400, {"error": "Expense title + amount chahinchha"})
                    with store.lock:
                        store.db.execute(
                            "INSERT INTO lite_expenses(title,amount,note,created_at) "
                            "VALUES(?,?,?,?)",
                            (d["title"], amount, d.get("note"),
                             datetime.now().isoformat(timespec="seconds")))
                        store.db.commit()
                    return self._send(200, {"ok": True})
                if u.path == "/api/due-pay":
                    amount = money(d.get("amount"))
                    method = str(d.get("method") or "CASH").upper()
                    if amount <= 0 or method not in PAYMENT_METHODS[:-1]:
                        return self._send(400, {"error": "Due payment mildaina"})
                    with store.lock:
                        cust = store.db.execute(
                            "SELECT * FROM lite_customers WHERE id=?",
                            (d.get("customer_id"),)).fetchone()
                        if cust is None:
                            return self._send(404, {"error": "Customer bhettiyena"})
                        if amount > cust["total_due"]:
                            return self._send(400, {"error": "Due bhanda badi tirna mildaina"})
                        store.db.execute(
                            "UPDATE lite_customers SET total_due=total_due-? WHERE id=?",
                            (amount, d["customer_id"]))
                        store.db.execute(
                            "INSERT INTO lite_due_payments(customer_id,amount,method,created_at) "
                            "VALUES(?,?,?,?)",
                            (d["customer_id"], amount, method,
                             datetime.now().isoformat(timespec="seconds")))
                        store.db.commit()
                    return self._send(200, {"ok": True})
                return self._send(404, {"error": "Not found"})
            except (ValueError, sqlite3.IntegrityError) as exc:
                return self._send(400, {"error": str(exc)})
            except Exception as exc:
                return self._send(500, {"error": str(exc)})

    return Handler


def main(argv=None):
    ap = argparse.ArgumentParser(description=APP + " (32-bit antiX edition)")
    ap.add_argument("--host", default="127.0.0.1",
                    help="127.0.0.1 = this PC only; 0.0.0.0 = shop LAN terminal pani")
    ap.add_argument("--port", type=int, default=1995)
    ap.add_argument("--db", default=os.path.expanduser("~/nfs-lite-data/nfs-lite.db"))
    ap.add_argument("--import-only", action="store_true",
                    help="import garera server nachalai niskine")
    ap.add_argument("--import-posdb", metavar="PATH",
                    help="full NFS POS ko data/pos.db bata product/customer/settings import")
    args = ap.parse_args(argv)
    store = Store(args.db)
    if args.import_posdb:
        print("Import:", import_pos_db(store, args.import_posdb))
        if args.import_only:
            return 0
    env_pw = os.environ.get("NFS_LITE_PASSWORD")
    if env_pw and not store.has_user():
        store.create_user("admin", env_pw)
        print("Admin user baniyo (NFS_LITE_PASSWORD bata)")
    server = ThreadingHTTPServer((args.host, args.port), make_handler(store))
    print("%s chalyo: http://%s:%d  (db: %s)" % (APP, args.host, args.port, args.db))
    print("Band garna Ctrl+C. Backup = db file copy gara.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
