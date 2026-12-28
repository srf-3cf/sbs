import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createAdminActionsRouter } from './server/adminActions.ts';
import { createReceiptRouter, type ReceiptCaller } from './server/receiptCheckout.ts';
import { InMemoryTransactionalDb } from './receipts.test.ts';

async function createAdminTestServer(db: InMemoryTransactionalDb) {
  const tokens = new Map<string, ReceiptCaller>([
    [
      'boot-admin-token',
      {
        uid: 'boot_admin_uid',
        authType: 'firebase',
        email: 'rexofficial545@gmail.com',
        emailVerified: true,
      },
    ],
    [
      'admin-token',
      {
        uid: 'admin_uid_1',
        authType: 'firebase',
        email: 'manager@example.com',
        emailVerified: true,
      },
    ],
    [
      'staff-token',
      {
        uid: 'staff_uid_1',
        authType: 'firebase',
        email: 'cashier@example.com',
        emailVerified: true,
      },
    ],
    [
      'customer-token',
      {
        uid: 'customer_uid_1',
        authType: 'firebase',
        email: 'buyer@example.com',
        emailVerified: true,
      },
    ],
    [
      'phone-token',
      {
        uid: 'phone_uid_1',
        authType: 'phone',
        phone: '+989121112233',
      },
    ],
  ]);

  const resolveCaller = async (req: express.Request): Promise<ReceiptCaller | null> => {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) return null;
    return tokens.get(auth.slice('Bearer '.length).trim()) || null;
  };

  const app = express();
  app.use(express.json());
  app.use(
    createReceiptRouter({
      db,
      resolveCaller,
      bootstrappedAdminEmail: 'rexofficial545@gmail.com',
    })
  );
  app.use(
    createAdminActionsRouter({
      db,
      resolveCaller,
      bootstrappedAdminEmail: 'rexofficial545@gmail.com',
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function runTests(): Promise<void> {
  const db = new InMemoryTransactionalDb();
  db.seed('admins/admin_uid_1', {
    uid: 'admin_uid_1',
    email: 'manager@example.com',
    displayName: 'Store Manager',
    role: 'admin',
  });
  db.seed('staff/staff_uid_1', {
    uid: 'staff_uid_1',
    email: 'cashier@example.com',
    displayName: 'Store Staff',
    role: 'staff',
  });
  db.seed('storeSettings/general', {
    storeName: 'فروشگاه اسکن‌پی',
    terminalId: 'POS-4821',
    defaultVatEnabled: false,
    vatPercent: 10,
  });
  db.seed('products/6260123400011', {
    barcode: '6260123400011',
    name: 'شیر کم‌چرب',
    brand: 'کاله',
    category: 'لبنیات',
    unit: '۱ لیتر',
    price: 50000,
    stock: 10,
    isActive: true,
    createdBy: 'boot_admin_uid',
    updatedBy: 'boot_admin_uid',
  });
  db.seed('products/6260123400028', {
    barcode: '6260123400028',
    name: 'چای سیاه',
    brand: 'گلستان',
    category: 'نوشیدنی',
    unit: '۵۰۰ گرم',
    price: 120000,
    stock: 5,
    isActive: true,
    createdBy: 'boot_admin_uid',
    updatedBy: 'boot_admin_uid',
  });
  db.seed('users/phone_uid_1/private/info', {
    userId: 'phone_uid_1',
    displayName: 'خریدار تستی',
    walletBalance: 300000,
  });

  const { server, baseUrl } = await createAdminTestServer(db);
  try {
    // -----------------------------------------------------------------------
    // 1. Checkout with wallet, then Admin transactional refund & Double-refund rejection
    // -----------------------------------------------------------------------
    const checkoutRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer phone-token',
      },
      body: JSON.stringify({
        requestId: 'req-refund-wallet-1',
        items: [
          { barcode: '6260123400011', quantity: 2 }, // 100,000
          { barcode: '6260123400028', quantity: 1 }, // 120,000
        ],
        discountCode: null,
        paymentMethod: 'wallet',
      }),
    });
    assert.equal(checkoutRes.status, 201);
    const checkoutBody = (await checkoutRes.json()) as {
      receipt: { id: string; total: number };
      walletBalance: number;
    };
    assert.equal(checkoutBody.receipt.total, 220000);
    assert.equal(checkoutBody.walletBalance, 80000);
    assert.equal(db.peek('products/6260123400011')?.stock, 8);
    assert.equal(db.peek('products/6260123400028')?.stock, 4);

    const receiptId = checkoutBody.receipt.id;

    // Customer & Staff CANNOT refund
    const custRefundRes = await fetch(`${baseUrl}/api/admin/receipts/${receiptId}/refund`, {
      method: 'POST',
      headers: { Authorization: 'Bearer customer-token' },
    });
    assert.equal(custRefundRes.status, 403);

    const staffRefundRes = await fetch(`${baseUrl}/api/admin/receipts/${receiptId}/refund`, {
      method: 'POST',
      headers: { Authorization: 'Bearer staff-token' },
    });
    assert.equal(staffRefundRes.status, 403);

    // Admin refunds once -> restores stock, credits walletBalance back to 300,000, sets status = 'refunded', writes auditLog
    const adminRefundRes = await fetch(`${baseUrl}/api/admin/receipts/${receiptId}/refund`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token' },
    });
    assert.equal(adminRefundRes.status, 200);
    const refundData = (await adminRefundRes.json()) as {
      ok: boolean;
      status: string;
      restoredUnits: number;
      walletRefundedAmount: number;
      newWalletBalance: number;
    };
    assert.equal(refundData.ok, true);
    assert.equal(refundData.status, 'refunded');
    assert.equal(refundData.restoredUnits, 3);
    assert.equal(refundData.walletRefundedAmount, 220000);
    assert.equal(refundData.newWalletBalance, 300000);
    assert.equal(db.peek(`receipts/${receiptId}`)?.status, 'refunded');
    assert.equal(db.peek('products/6260123400011')?.stock, 10);
    assert.equal(db.peek('products/6260123400028')?.stock, 5);
    assert.equal(db.peek('users/phone_uid_1/private/info')?.walletBalance, 300000);

    const refundAuditLogs = db
      .listCollection('auditLogs')
      .filter((l) => l.data.action === 'receipt_refund' && l.data.targetId === receiptId);
    assert.equal(refundAuditLogs.length, 1);

    // DOUBLE REFUND MUST FAIL (409) and MUST NOT double-restore stock or double-credit wallet
    const doubleRefundRes = await fetch(`${baseUrl}/api/admin/receipts/${receiptId}/refund`, {
      method: 'POST',
      headers: { Authorization: 'Bearer boot-admin-token' },
    });
    assert.equal(doubleRefundRes.status, 409);
    assert.equal(db.peek('products/6260123400011')?.stock, 10);
    assert.equal(db.peek('products/6260123400028')?.stock, 5);
    assert.equal(db.peek('users/phone_uid_1/private/info')?.walletBalance, 300000);
    assert.equal(
      db.listCollection('auditLogs').filter((l) => l.data.action === 'receipt_refund').length,
      1
    );

    // Card refund restores stock WITHOUT changing walletBalance
    const cardCheckoutRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer phone-token',
      },
      body: JSON.stringify({
        requestId: 'req-refund-card-1',
        items: [{ barcode: '6260123400011', quantity: 1 }],
        discountCode: null,
        paymentMethod: 'card',
      }),
    });
    assert.equal(cardCheckoutRes.status, 201);
    const cardCheckoutBody = (await cardCheckoutRes.json()) as { receipt: { id: string } };
    assert.equal(db.peek('products/6260123400011')?.stock, 9);

    const cardRefundRes = await fetch(
      `${baseUrl}/api/admin/receipts/${cardCheckoutBody.receipt.id}/refund`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-token' },
      }
    );
    assert.equal(cardRefundRes.status, 200);
    const cardRefundBody = (await cardRefundRes.json()) as { walletRefundedAmount: number };
    assert.equal(cardRefundBody.walletRefundedAmount, 0);
    assert.equal(db.peek('products/6260123400011')?.stock, 10);
    assert.equal(db.peek('users/phone_uid_1/private/info')?.walletBalance, 300000);

    // -----------------------------------------------------------------------
    // 2. Price vs Stock RBAC + Server Audit Logs
    // -----------------------------------------------------------------------
    // Staff CANNOT change product price
    const staffPriceRes = await fetch(`${baseUrl}/api/admin/products/6260123400011`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer staff-token',
      },
      body: JSON.stringify({ price: 1000, stock: 12 }),
    });
    assert.equal(staffPriceRes.status, 403);
    assert.equal(db.peek('products/6260123400011')?.price, 50000);
    assert.equal(db.peek('products/6260123400011')?.stock, 10);

    // Staff CANNOT create new products
    const staffCreateRes = await fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer staff-token',
      },
      body: JSON.stringify({
        barcode: '6260123499999',
        name: 'کالای تست',
        brand: 'تست',
        category: 'سایر',
        unit: '۱ عدد',
        price: 10000,
        stock: 5,
      }),
    });
    assert.equal(staffCreateRes.status, 403);

    // Staff CAN change stock -> writes server audit log
    const staffStockRes = await fetch(`${baseUrl}/api/admin/products/6260123400011`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer staff-token',
      },
      body: JSON.stringify({ stock: 35 }),
    });
    assert.equal(staffStockRes.status, 200);
    assert.equal(db.peek('products/6260123400011')?.stock, 35);
    assert.equal(db.peek('products/6260123400011')?.price, 50000);

    // Admin CAN change price & stock -> writes server audit logs
    const adminPriceRes = await fetch(`${baseUrl}/api/admin/products/6260123400011`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
      },
      body: JSON.stringify({ price: 54000, stock: 40 }),
    });
    assert.equal(adminPriceRes.status, 200);
    assert.equal(db.peek('products/6260123400011')?.price, 54000);
    assert.equal(db.peek('products/6260123400011')?.stock, 40);

    const productLogs = db
      .listCollection('auditLogs')
      .filter((l) => l.data.targetType === 'product' && l.data.targetId === '6260123400011');
    assert.ok(productLogs.length >= 3, 'Expected server audit logs for stock & price edits');

    // -----------------------------------------------------------------------
    // 3. Bulk Excel Import RBAC & Batch Upsert + Audit Logs
    // -----------------------------------------------------------------------
    const staffBulkRes = await fetch(`${baseUrl}/api/admin/products/bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer staff-token',
      },
      body: JSON.stringify({
        items: [
          {
            barcode: '6260123400777',
            name: 'بیسکویت ساقه طلایی',
            brand: 'مینو',
            category: 'تنقلات',
            unit: '۲۰۰ گرم',
            price: 32000,
            stock: 60,
          },
        ],
      }),
    });
    assert.equal(staffBulkRes.status, 403);

    const adminBulkRes = await fetch(`${baseUrl}/api/admin/products/bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
      },
      body: JSON.stringify({
        items: [
          {
            barcode: '6260123400777',
            name: 'بیسکویت ساقه طلایی',
            brand: 'مینو',
            category: 'تنقلات',
            unit: '۲۰۰ گرم',
            price: 32000,
            stock: 60,
          },
          {
            barcode: '6260123400028',
            name: 'چای سیاه ممتاز',
            brand: 'گلستان',
            category: 'نوشیدنی',
            unit: '۵۰۰ گرم',
            price: 135000,
            stock: 25,
          },
        ],
      }),
    });
    assert.equal(adminBulkRes.status, 201);
    const bulkBody = (await adminBulkRes.json()) as {
      createdCount: number;
      updatedCount: number;
      totalProcessed: number;
    };
    assert.equal(bulkBody.createdCount, 1);
    assert.equal(bulkBody.updatedCount, 1);
    assert.equal(bulkBody.totalProcessed, 2);
    assert.equal(db.peek('products/6260123400777')?.price, 32000);
    assert.equal(db.peek('products/6260123400028')?.price, 135000);

    // -----------------------------------------------------------------------
    // 4. Role Grant / Revoke & Server Audit Logs
    // -----------------------------------------------------------------------
    // Regular admin cannot grant another admin
    const adminGrantAdminRes = await fetch(`${baseUrl}/api/admin/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
      },
      body: JSON.stringify({
        collectionName: 'admins',
        uid: 'new_admin_uid',
        email: 'newadmin@example.com',
        displayName: 'New Admin',
      }),
    });
    assert.equal(adminGrantAdminRes.status, 403);

    // Admin grants & revokes staff -> writes role_grant & role_revoke audit logs
    const grantStaffRes = await fetch(`${baseUrl}/api/admin/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
      },
      body: JSON.stringify({
        collectionName: 'staff',
        uid: 'staff_uid_2',
        email: 'staff2@example.com',
        displayName: 'Staff Two',
      }),
    });
    assert.equal(grantStaffRes.status, 201);
    assert.equal(db.peek('staff/staff_uid_2')?.role, 'staff');

    const revokeStaffRes = await fetch(`${baseUrl}/api/admin/roles/staff/staff_uid_2`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer admin-token' },
    });
    assert.equal(revokeStaffRes.status, 200);
    assert.equal(db.peek('staff/staff_uid_2'), undefined);

    const roleLogs = db
      .listCollection('auditLogs')
      .filter((l) => l.data.targetType === 'role' && l.data.targetId === 'staff_uid_2');
    assert.deepEqual(
      roleLogs.map((l) => l.data.action),
      ['role_grant', 'role_revoke']
    );

    console.log(
      '✓ Server admin tests passed: single-use wallet/card refunds (409 double-refund blocked), price vs stock RBAC, Excel bulk import, and server audit logs verified.'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

void runTests().catch((err) => {
  console.error('✗ Server admin test failed:', err);
  process.exit(1);
});
