#!/usr/bin/env python3
"""NFS POS Lite tests: python3 -m unittest discover -s lite/tests -v"""
import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
import urllib.request
from datetime import date
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import nfs_lite as L  # noqa: E402


class LiteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = L.Store(os.path.join(self.tmp.name, "lite.db"))
        self.p1 = self.store.save_product(
            {"name": "T-Shirt", "barcode": "111", "purchase_price": 400,
             "selling_price": 650, "stock": 10})
        self.p2 = self.store.save_product(
            {"name": "Cap", "barcode": "222", "purchase_price": 150,
             "selling_price": 300, "stock": 2})

    def tearDown(self):
        self.store.db.close()
        self.tmp.cleanup()

    def test_bs_and_fiscal_year(self):
        self.assertEqual(L.ad_to_bs(date(2026, 12, 29)),
                         {"year": 2083, "month": 9, "day": 14})
        self.assertEqual(L.fiscal_year_label(date(2026, 12, 29)), "2083/84")
        self.assertEqual(L.fiscal_year_label(date(2027, 5, 1)), "2083/84")
        self.assertTrue(L.is_valid_pan("123456789"))
        self.assertFalse(L.is_valid_pan("12345"))

    def test_checkout_cash_stock_and_bill_number(self):
        inv = self.store.checkout({
            "items": [{"product_id": self.p1["id"], "qty": 2}],
            "payment_method": "CASH", "amount_paid": 2000, "discount_amount": 100})
        self.assertEqual(inv["total"], 1200)
        self.assertEqual(inv["change_due"], 800)
        self.assertTrue(inv["bill_number"].endswith("-0001"))
        self.assertEqual(self.store.one(
            "SELECT stock FROM lite_products WHERE id=?", (self.p1["id"],))["stock"], 8)
        inv2 = self.store.checkout({
            "items": [{"product_id": self.p2["id"], "qty": 1}],
            "payment_method": "ESEWA", "amount_paid": 300})
        self.assertTrue(inv2["bill_number"].endswith("-0002"))

    def test_upi_rejected_and_stock_guard(self):
        with self.assertRaises(ValueError):
            self.store.checkout({"items": [{"product_id": self.p1["id"], "qty": 1}],
                                 "payment_method": "UPI", "amount_paid": 650})
        with self.assertRaises(ValueError):
            self.store.checkout({"items": [{"product_id": self.p2["id"], "qty": 99}],
                                 "payment_method": "CASH", "amount_paid": 99999})
        # Failed checkout must not deduct stock or burn a bill number.
        inv = self.store.checkout({"items": [{"product_id": self.p2["id"], "qty": 1}],
                                   "payment_method": "QR", "amount_paid": 300})
        self.assertTrue(inv["bill_number"].endswith("-0001"))

    def test_udharo_split_and_vat(self):
        self.store.set_settings({"pan_number": "123456789", "vat_registered": "1"})
        cust = self.store.save_customer({"name": "Ram", "phone": "9800000000"})
        inv = self.store.checkout({
            "items": [{"product_id": self.p1["id"], "qty": 1}],
            "payment_method": "SPLIT", "customer_id": cust["id"],
            "payments": [{"method": "CASH", "amount": 200},
                         {"method": "ESEWA", "amount": 200}]})
        self.assertEqual(inv["due_amount"], 250)
        self.assertEqual(inv["seller_pan"], "123456789")
        self.assertAlmostEqual(inv["vat_amount"], round(650 - 650 / 1.13, 2))
        self.assertEqual(self.store.one(
            "SELECT total_due FROM lite_customers WHERE id=?", (cust["id"],))["total_due"], 250)
        with self.assertRaises(ValueError):  # udharo without customer
            self.store.checkout({"items": [{"product_id": self.p2["id"], "qty": 1}],
                                 "payment_method": "CASH", "amount_paid": 100})

    def test_report(self):
        self.store.checkout({"items": [{"product_id": self.p1["id"], "qty": 1}],
                             "payment_method": "FONEPAY", "amount_paid": 650})
        today = date.today().isoformat()
        rep = self.store.report(today, today)
        self.assertEqual(rep["sales"]["bills"], 1)
        self.assertEqual(rep["gross_profit"], 250)
        self.assertEqual(rep["payments"][0]["method"], "FONEPAY")

    def test_import_pos_db(self):
        src_path = os.path.join(self.tmp.name, "pos.db")
        src = sqlite3.connect(src_path)
        src.executescript("""
          CREATE TABLE Product(id INTEGER PRIMARY KEY,nfsCode TEXT,barcode TEXT,
            name TEXT,category TEXT,purchasePrice REAL,sellingPrice REAL,stock REAL,unit TEXT);
          CREATE TABLE Customer(id INTEGER PRIMARY KEY,name TEXT,phone TEXT,address TEXT,
            panNumber TEXT,totalDue REAL,totalSpent REAL,visits INTEGER);
          CREATE TABLE ShopSettings(id INTEGER PRIMARY KEY,shopName TEXT,address1 TEXT,
            city TEXT,phone TEXT,panNumber TEXT,vatRegistered INTEGER,billPrefix TEXT,
            esewaAccountId TEXT,fonepayAccountId TEXT,qrAccountId TEXT);
          INSERT INTO Product VALUES(1,'NFS-001','999','Imported Kurta','Cloth',800,1200,5,'PCS');
          INSERT INTO Product VALUES(2,'NFS-002','111','Duplicate barcode','x',1,2,1,'PCS');
          INSERT INTO Customer VALUES(1,'Sita','9811111111','Ktm',NULL,500,3000,3);
          INSERT INTO ShopSettings VALUES(1,'Nischal Fancy Store','Bazar','Kathmandu',
            '98','123456789',0,'','esewa-id','','');
        """)
        src.commit()
        src.close()
        counts = L.import_pos_db(self.store, src_path)
        self.assertEqual(counts["products"], 1)   # barcode 111 already exists
        self.assertEqual(counts["customers"], 1)
        self.assertEqual(counts["skipped"], 1)
        self.assertEqual(self.store.settings()["pan_number"], "123456789")
        self.assertEqual(self.store.settings()["esewa_id"], "esewa-id")
        with self.assertRaises(ValueError):
            L.import_pos_db(self.store, os.path.join(self.tmp.name, "lite.db"))

    def test_auth_and_http_flow(self):
        self.assertFalse(self.store.has_user())
        self.store.create_user("admin", "secret1")
        self.assertTrue(self.store.check_password("admin", "secret1"))
        self.assertFalse(self.store.check_password("admin", "wrong"))
        server = ThreadingHTTPServer(("127.0.0.1", 0), L.make_handler(self.store))
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            def call(path, data=None, cookie=None):
                req = urllib.request.Request(
                    "http://127.0.0.1:%d%s" % (port, path),
                    data=json.dumps(data).encode() if data is not None else None,
                    headers={"Content-Type": "application/json",
                             **({"Cookie": cookie} if cookie else {})})
                try:
                    with urllib.request.urlopen(req, timeout=5) as r:
                        return r.status, json.loads(r.read() or b"{}"), r.headers
                except urllib.error.HTTPError as e:
                    return e.code, json.loads(e.read() or b"{}"), e.headers

            code, _, _ = call("/api/products")
            self.assertEqual(code, 401)
            code, _, headers = call("/api/login", {"name": "admin", "password": "secret1"})
            self.assertEqual(code, 200)
            cookie = headers["Set-Cookie"].split(";")[0]
            code, products, _ = call("/api/products", cookie=cookie)
            self.assertEqual((code, len(products)), (200, 2))
            code, inv, _ = call("/api/checkout",
                                {"items": [{"product_id": self.p1["id"], "qty": 1}],
                                 "payment_method": "CARD", "amount_paid": 650}, cookie)
            self.assertEqual(code, 200)
            self.assertEqual(inv["total"], 650)
            with urllib.request.urlopen("http://127.0.0.1:%d/" % port, timeout=5) as r:
                self.assertIn(b"NFS POS Lite", r.read())
        finally:
            server.shutdown()


if __name__ == "__main__":
    unittest.main()
