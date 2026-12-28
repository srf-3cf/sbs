import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  createReceiptRouter,
  type ReceiptCaller,
  type ReceiptDbAdapter,
  type ReceiptDocRef,
  type ReceiptQuery,
  type ReceiptTx,
} from './server/receiptCheckout.ts';

/**
 * In-memory transactional Firestore test double supporting atomic reads,
 * staged writes/updates, subcollections, and rollback on transaction error.
 */
export class InMemoryTransactionalDb implements ReceiptDbAdapter {
  private docs = new Map<string, Record<string, unknown>>();
  private txChain: Promise<unknown> = Promise.resolve();

  seed(docPath: string, data: Record<string, unknown>): void {
    this.docs.set(docPath, structuredClone(data));
  }

  peek(docPath: string): Record<string, unknown> | undefined {
    const val = this.docs.get(docPath);
    return val ? structuredClone(val) : undefined;
  }

  listCollection(collectionPath: string): Array<{ id: string; path: string; data: Record<string, unknown> }> {
    const prefix = `${collectionPath}/`;
    const out: Array<{ id: string; path: string; data: Record<string, unknown> }> = [];
    for (const [p, data] of this.docs.entries()) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (!rest.includes('/')) {
        out.push({ id: rest, path: p, data: structuredClone(data) });
      }
    }
    return out;
  }

  doc(docPath: string): ReceiptDocRef {
    const parts = docPath.split('/');
    const id = parts[parts.length - 1];
    const makeRef = (fullPath: string): ReceiptDocRef => {
      const segs = fullPath.split('/');
      const docId = segs[segs.length - 1];
      return {
        id: docId,
        path: fullPath,
        collection(name: string) {
          const colPath = `${fullPath}/${name}`;
          return {
            doc(subId: string) {
              return makeRef(`${colPath}/${subId}`);
            },
            limit(n: number): ReceiptQuery & { _colPath: string; _limit: number } {
              return {
                _colPath: colPath,
                _limit: n,
                limit(nextN: number) {
                  return { _colPath: colPath, _limit: nextN, limit: this.limit } as ReceiptQuery & {
                    _colPath: string;
                    _limit: number;
                  };
                },
              };
            },
          };
        },
      };
    };
    assert.ok(id);
    return makeRef(docPath);
  }

  async getDoc(docPath: string) {
    const raw = this.docs.get(docPath);
    const id = docPath.split('/').pop() || '';
    return {
      exists: Boolean(raw),
      id,
      data: () => (raw ? structuredClone(raw) : undefined),
    };
  }

  async queryCollection(
    collectionPath: string,
    whereField: string,
    whereValue: string,
    limitCount: number
  ) {
    return this.listCollection(collectionPath)
      .filter((entry) => entry.data[whereField] === whereValue)
      .slice(0, limitCount)
      .map((entry) => ({
        exists: true,
        id: entry.id,
        data: () => structuredClone(entry.data),
      }));
  }

  async listSubcollection(parentDocPath: string, subcollection: string, limitCount: number) {
    return this.listCollection(`${parentDocPath}/${subcollection}`)
      .slice(0, limitCount)
      .map((entry) => ({
        exists: true,
        id: entry.id,
        data: () => structuredClone(entry.data),
      }));
  }

  async runTransaction<T>(fn: (tx: ReceiptTx) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const working = new Map<string, Record<string, unknown>>();
      for (const [k, v] of this.docs.entries()) {
        working.set(k, structuredClone(v));
      }

      const stagedOps: Array<() => void> = [];
      let writeStarted = false;

      const tx: ReceiptTx = {
        async get(ref: ReceiptDocRef) {
          assert.equal(writeStarted, false, 'Firestore transactions require all reads before writes');
          const raw = working.get(ref.path);
          return {
            exists: Boolean(raw),
            id: ref.id,
            data: () => (raw ? structuredClone(raw) : undefined),
          };
        },
        async getQuery(query: ReceiptQuery) {
          assert.equal(writeStarted, false, 'Firestore transactions require all reads before writes');
          const q = query as ReceiptQuery & { _colPath: string; _limit: number };
          const prefix = `${q._colPath}/`;
          const matches: Array<{ exists: boolean; id: string; data: () => Record<string, unknown> }> = [];
          for (const [p, data] of working.entries()) {
            if (!p.startsWith(prefix)) continue;
            const rest = p.slice(prefix.length);
            if (!rest.includes('/')) {
              matches.push({
                exists: true,
                id: rest,
                data: () => structuredClone(data),
              });
            }
          }
          return { docs: matches.slice(0, q._limit) };
        },
        set(ref: ReceiptDocRef, data: Record<string, unknown>) {
          writeStarted = true;
          const copy = structuredClone(data);
          stagedOps.push(() => {
            working.set(ref.path, copy);
          });
        },
        update(ref: ReceiptDocRef, data: Record<string, unknown>) {
          writeStarted = true;
          const copy = structuredClone(data);
          stagedOps.push(() => {
            const current = working.get(ref.path);
            if (!current) throw new Error(`Document does not exist: ${ref.path}`);
            working.set(ref.path, { ...current, ...copy });
          });
        },
        delete(ref: ReceiptDocRef) {
          writeStarted = true;
          stagedOps.push(() => {
            working.delete(ref.path);
          });
        },
      };

      const result = await fn(tx);
      for (const op of stagedOps) op();
      this.docs = working;
      return result;
    };

    const next = this.txChain.then(run, run);
    this.txChain = next.catch(() => undefined);
    return next;
  }

  now(): string {
    return new Date().toISOString();
  }

  toIsoString(value: unknown): string {
    return typeof value === 'string' ? value : new Date().toISOString();
  }
}

async function createTestServer(db: InMemoryTransactionalDb) {
  const tokens = new Map<string, ReceiptCaller>([
    [
      'phone-token-1',
      { uid: 'phone_user_1', authType: 'phone', phone: '+989120000001' },
    ],
    [
      'google-token-2',
      { uid: 'google_user_2', authType: 'firebase', email: 'buyer2@example.com', emailVerified: true },
    ],
  ]);

  const app = express();
  app.use(express.json());
  app.use(
    createReceiptRouter({
      db,
      resolveCaller: async (req) => {
        const auth = req.headers.authorization || '';
        if (!auth.startsWith('Bearer ')) return null;
        return tokens.get(auth.slice('Bearer '.length).trim()) || null;
      },
      bootstrappedAdminEmail: 'rexofficial545@gmail.com',
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
}

async function runTests(): Promise<void> {
  const db = new InMemoryTransactionalDb();
  db.seed('storeSettings/general', {
    storeName: 'فروشگاه تست',
    terminalId: 'POS-9999',
    defaultVatEnabled: true,
    vatPercent: 10,
  });
  db.seed('products/6260123400011', {
    barcode: '6260123400011',
    name: 'شیر کم‌چرب',
    brand: 'کاله',
    category: 'لبنیات',
    unit: '۱ لیتر',
    price: 48000,
    stock: 10,
    isActive: true,
  });
  db.seed('products/6260123400028', {
    barcode: '6260123400028',
    name: 'قهوه اسپرسو',
    brand: 'بن‌مانو',
    category: 'نوشیدنی',
    unit: '۲۵۰ گرم',
    price: 65000,
    stock: 2,
    isActive: true,
  });
  db.seed('products/6260123400099', {
    barcode: '6260123400099',
    name: 'کالای غیرفعال',
    brand: 'تست',
    category: 'سایر',
    unit: '۱ عدد',
    price: 20000,
    stock: 10,
    isActive: false,
  });
  db.seed('promoCodes/OFF10', {
    code: 'OFF10',
    type: 'percent',
    value: 10,
    label: '۱۰٪ تخفیف',
    minTotal: 50000,
    isActive: true,
  });
  db.seed('users/phone_user_1/private/info', {
    userId: 'phone_user_1',
    walletBalance: 500000,
  });

  const { server, baseUrl } = await createTestServer(db);
  try {
    // 0. Unauthenticated request is rejected
    const unauthRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-unauth-0001',
        items: [{ barcode: '6260123400011', quantity: 1 }],
        discountCode: null,
        vatEnabled: true,
        paymentMethod: 'card',
      }),
    });
    assert.equal(unauthRes.status, 401);

    // 1. Tampered price / totals / vatEnabled / ownerId are completely ignored; Firestore prices & promo & storeSettings VAT are used
    const tamperRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer phone-token-1',
      },
      body: JSON.stringify({
        requestId: 'req-tamper-0001',
        items: [{ barcode: '6260123400011', quantity: 2, price: 1, lineTotal: 2 }],
        price: 1,
        subtotal: 2,
        discountAmount: 999999,
        vatAmount: 0,
        total: 2,
        ownerId: 'attacker-uid',
        discountCode: 'OFF10',
        vatEnabled: false,
        paymentMethod: 'card',
      }),
    });
    assert.equal(tamperRes.status, 201);
    const tamperData = (await tamperRes.json()) as {
      ok: boolean;
      deduplicated: boolean;
      receipt: {
        id: string;
        receiptNumber: string;
        ownerId: string;
        subtotal: number;
        discountAmount: number;
        vatEnabled: boolean;
        vatAmount: number;
        total: number;
        items: Array<{ quantity: number; product: { price: number } }>;
      };
    };
    assert.equal(tamperData.ok, true);
    assert.equal(tamperData.deduplicated, false);
    assert.match(tamperData.receipt.receiptNumber, /^SP-\d{6}-\d{5}$/);
    assert.equal(tamperData.receipt.ownerId, 'phone_user_1');
    assert.equal(tamperData.receipt.items[0].product.price, 48000);
    assert.equal(tamperData.receipt.subtotal, 96000);
    assert.equal(tamperData.receipt.discountAmount, 9600);
    assert.equal(tamperData.receipt.vatEnabled, true);
    assert.equal(tamperData.receipt.vatAmount, 8640);
    assert.equal(tamperData.receipt.total, 95040);
    assert.equal(db.peek('products/6260123400011')?.stock, 8);

    // Verify GET /api/receipts reads saved receipt from Firestore
    const listRes = await fetch(`${baseUrl}/api/receipts`, {
      headers: { Authorization: 'Bearer phone-token-1' },
    });
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { ok: boolean; receipts: Array<{ id: string; total: number }> };
    assert.equal(listData.receipts.length, 1);
    assert.equal(listData.receipts[0].id, tamperData.receipt.id);
    assert.equal(listData.receipts[0].total, 95040);

    // 2. Insufficient stock fails atomically (no stock decremented, no receipt created)
    const lowStockRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer phone-token-1',
      },
      body: JSON.stringify({
        requestId: 'req-lowstock-0001',
        items: [
          { barcode: '6260123400011', quantity: 1 },
          { barcode: '6260123400028', quantity: 3 },
        ],
        discountCode: null,
        paymentMethod: 'card',
      }),
    });
    assert.equal(lowStockRes.status, 400);
    assert.equal(db.peek('products/6260123400011')?.stock, 8);
    assert.equal(db.peek('products/6260123400028')?.stock, 2);
    assert.equal(db.listCollection('receipts').length, 1);

    // Inactive product also fails cleanly
    const inactiveRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer phone-token-1',
      },
      body: JSON.stringify({
        requestId: 'req-inactive-0001',
        items: [{ barcode: '6260123400099', quantity: 1 }],
        discountCode: null,
        paymentMethod: 'card',
      }),
    });
    assert.equal(inactiveRes.status, 400);
    assert.equal(db.listCollection('receipts').length, 1);

    // 3. Duplicate requestId from the same user is idempotent & safe (and storeSettings defaultVatEnabled=false is respected even if client sends vatEnabled=true)
    db.seed('storeSettings/general', {
      storeName: 'فروشگاه تست',
      terminalId: 'POS-9999',
      defaultVatEnabled: false,
      vatPercent: 10,
    });
    const dupPayload = {
      requestId: 'req-idempotent-0001',
      items: [{ barcode: '6260123400011', quantity: 2 }],
      discountCode: null,
      vatEnabled: true,
      paymentMethod: 'wallet',
    };

    const firstRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer phone-token-1',
      },
      body: JSON.stringify(dupPayload),
    });
    assert.equal(firstRes.status, 201);
    const firstData = (await firstRes.json()) as {
      ok: boolean;
      deduplicated: boolean;
      walletBalance: number;
      receipt: { id: string; vatEnabled: boolean; vatAmount: number; total: number };
    };
    assert.equal(firstData.ok, true);
    assert.equal(firstData.deduplicated, false);
    assert.equal(firstData.receipt.vatEnabled, false);
    assert.equal(firstData.receipt.vatAmount, 0);
    assert.equal(firstData.receipt.total, 96000);
    assert.equal(firstData.walletBalance, 404000);
    assert.equal(db.peek('products/6260123400011')?.stock, 6);
    assert.equal(db.listCollection('receipts').length, 2);

    // Retry with identical requestId from same user must NOT create a 2nd receipt or decrement stock/wallet again
    const retryRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer phone-token-1',
      },
      body: JSON.stringify(dupPayload),
    });
    assert.equal(retryRes.status, 200);
    const retryData = (await retryRes.json()) as {
      ok: boolean;
      deduplicated: boolean;
      walletBalance: number;
      receipt: { id: string; total: number };
    };
    assert.equal(retryData.ok, true);
    assert.equal(retryData.deduplicated, true);
    assert.equal(retryData.receipt.id, firstData.receipt.id);
    assert.equal(retryData.receipt.total, 96000);
    assert.equal(retryData.walletBalance, 404000);
    assert.equal(db.peek('products/6260123400011')?.stock, 6);
    assert.equal(db.peek('users/phone_user_1/private/info')?.walletBalance, 404000);
    assert.equal(db.listCollection('receipts').length, 2);

    // Same requestId from a DIFFERENT user creates their own separate receipt
    const otherUserRes = await fetch(`${baseUrl}/api/receipts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer google-token-2',
      },
      body: JSON.stringify({
        requestId: 'req-idempotent-0001',
        items: [{ barcode: '6260123400011', quantity: 1 }],
        discountCode: null,
        paymentMethod: 'card',
      }),
    });
    assert.equal(otherUserRes.status, 201);
    const otherUserData = (await otherUserRes.json()) as {
      ok: boolean;
      deduplicated: boolean;
      receipt: { id: string; ownerId: string; total: number };
    };
    assert.equal(otherUserData.deduplicated, false);
    assert.equal(otherUserData.receipt.ownerId, 'google_user_2');
    assert.notEqual(otherUserData.receipt.id, firstData.receipt.id);
    assert.equal(db.peek('products/6260123400011')?.stock, 5);
    assert.equal(db.peek('products/6260123400011')?.lastReceiptId, otherUserData.receipt.id);
    assert.equal(db.listCollection('receipts').length, 3);

    // 4. Starter-tier caller-scoped DB adapter: phone-only sessions return 403 GOOGLE_AUTH_REQUIRED & maxDistinctItems is enforced
    const scopedApp = express();
    scopedApp.use(express.json());
    scopedApp.use(
      createReceiptRouter({
        resolveCaller: async (req) => {
          const auth = req.headers.authorization || '';
          if (auth === 'Bearer phone-only') {
            return { uid: 'phone_user_only', authType: 'phone', phone: '+989120000009' };
          }
          if (auth === 'Bearer google-caller') {
            return {
              uid: 'google_caller_1',
              authType: 'firebase',
              email: 'caller@example.com',
              emailVerified: true,
              idToken: 'fake-id-token',
            };
          }
          return null;
        },
        getDbForCaller: (caller) => (caller.authType === 'firebase' && caller.idToken ? db : null),
        bootstrappedAdminEmail: 'rexofficial545@gmail.com',
        maxDistinctItems: 1,
      })
    );
    const scopedServer = http.createServer(scopedApp);
    await new Promise<void>((resolve) => scopedServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const scopedAddr = scopedServer.address();
      assert.ok(scopedAddr && typeof scopedAddr === 'object');
      const scopedUrl = `http://127.0.0.1:${scopedAddr.port}`;

      const phoneCheckoutRes = await fetch(`${scopedUrl}/api/receipts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer phone-only' },
        body: JSON.stringify({
          requestId: 'req-phone-blocked-1',
          items: [{ barcode: '6260123400011', quantity: 1 }],
          paymentMethod: 'card',
        }),
      });
      assert.equal(phoneCheckoutRes.status, 403);
      const phoneBody = (await phoneCheckoutRes.json()) as { code?: string };
      assert.equal(phoneBody.code, 'GOOGLE_AUTH_REQUIRED');

      const tooManyRes = await fetch(`${scopedUrl}/api/receipts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer google-caller' },
        body: JSON.stringify({
          requestId: 'req-too-many-1',
          items: [
            { barcode: '6260123400011', quantity: 1 },
            { barcode: '6260123400028', quantity: 1 },
          ],
          paymentMethod: 'card',
        }),
      });
      assert.equal(tooManyRes.status, 400);
    } finally {
      await new Promise<void>((resolve) => scopedServer.close(() => resolve()));
    }

    console.log(
      '✓ Server receipt tests passed: tampered price & client vatEnabled ignored, insufficient stock failed atomically, duplicate requestId deduplicated safely, caller DB scoping verified.'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('receipts.test.ts');

if (isDirectRun) {
  void runTests().catch((err) => {
    console.error('✗ Server receipt test failed:', err);
    process.exit(1);
  });
}
