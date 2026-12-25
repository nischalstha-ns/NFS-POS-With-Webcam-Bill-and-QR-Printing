// Phase 3: exchange at checkout — return + new item on one bill, with the
// difference settled as pay-extra / refund / store credit / due.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';

test('exchange math: even, pay more, refund, credit, due', async () => {
  const srv = await startServer(4195);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });

    const mk = async (barcode, name, price, stock = 10) => {
      const r = await admin.post('/api/products', { barcode, name, purchasePrice: price / 2, sellingPrice: price, stock });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const shirt = await mk('1000000000001', 'Shirt', 1000);
    const jacket = await mk('1000000000002', 'Jacket', 1500);
    const cap = await mk('1000000000003', 'Cap', 600);

    const sell = async (items, extra = {}) => {
      const r = await admin.post('/api/invoices', { items, amountPaid: 100000, ...extra });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const exchange = async (body) => {
      const r = await admin.post('/api/invoices', { confirmPassword: PW, ...body });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };

    // Original sale: 1 shirt @1000.
    const orig = await sell([{ productId: shirt.id, quantity: 1 }], { amountPaid: 1000 });

    // EVEN exchange: return shirt, take another shirt -> nothing to pay.
    const even = await exchange({
      items: [{ productId: shirt.id, quantity: 1 }],
      returns: [{ invoiceId: orig.id, items: [{ invoiceItemId: orig.items[0].id, quantity: 1 }] }],
      amountPaid: 0,
    });
    assert.equal(even.totalAmount, 1000);
    assert.equal(even.returnValue, 1000);
    assert.equal(even.amountPaid, 0);
    assert.equal(even.refundValue, 0);
    assert.equal(even.dueAmount, 0);

    // PAY MORE: return the (even-exchanged) shirt, take jacket @1500 -> pay 500.
    const payMore = await exchange({
      items: [{ productId: jacket.id, quantity: 1 }],
      returns: [{ invoiceId: even.id, items: [{ invoiceItemId: even.items[0].id, quantity: 1 }] }],
      amountPaid: 500,
    });
    assert.equal(payMore.returnValue, 1000);
    assert.equal(payMore.amountPaid, 500);
    assert.equal(payMore.refundValue, 0);
    assert.equal(payMore.dueAmount, 0);

    // REFUND: return jacket, take cap @600 -> 900 back in cash.
    const refund = await exchange({
      items: [{ productId: cap.id, quantity: 1 }],
      returns: [{ invoiceId: payMore.id, items: [{ invoiceItemId: payMore.items[0].id, quantity: 1 }] }],
      amountPaid: 0,
      refundMode: 'CASH',
    });
    assert.equal(refund.returnValue, 1500);
    assert.equal(refund.refundValue, 900);
    assert.equal(refund.refundMode, 'CASH');

    // STORE CREDIT: return cap, take nothing -> 600 credit on the customer.
    const credit = await exchange({
      customerName: 'Sita',
      customerPhone: '9800000000',
      items: [],
      returns: [{ invoiceId: refund.id, items: [{ invoiceItemId: refund.items[0].id, quantity: 1 }] }],
      amountPaid: 0,
      refundMode: 'CREDIT',
    });
    assert.equal(credit.refundValue, 600);
    assert.equal(credit.refundMode, 'CREDIT');
    const cust = await admin.get('/api/customers/phone/9800000000');
    assert.equal(cust.data.creditBalance, 600);

    // DUE: exchange up but pay short with a customer -> difference as due.
    const orig2 = await sell([{ productId: cap.id, quantity: 1 }], { amountPaid: 600 });
    const due = await exchange({
      customerName: 'Sita',
      customerPhone: '9800000000',
      items: [{ productId: jacket.id, quantity: 1 }],
      returns: [{ invoiceId: orig2.id, items: [{ invoiceItemId: orig2.items[0].id, quantity: 1 }] }],
      amountPaid: 400, // owes 900, pays 400 -> 500 due
    });
    assert.equal(due.dueAmount, 500);
    const cust2 = await admin.get('/api/customers/phone/9800000000');
    assert.equal(cust2.data.totalDue, 500);

    // Stock sanity: shirt sold 1, returned, resold, returned = back to 10.
    const list = await admin.get('/api/products?q=Shirt');
    assert.equal(list.data[0].stock, 10);
  } finally {
    await srv.stop();
  }
});
