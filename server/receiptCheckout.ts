import crypto from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';

export interface ReceiptCaller {
  uid: string;
  authType: 'phone' | 'firebase';
  phone?: string;
  email?: string;
  emailVerified?: boolean;
  idToken?: string;
}

export interface ReceiptDocSnapshot {
  exists: boolean;
  id: string;
  data(): Record<string, unknown> | undefined;
}

export interface ReceiptQuerySnapshot {
  docs: ReceiptDocSnapshot[];
}

export interface ReceiptQuery {
  limit(n: number): ReceiptQuery;
}

export interface ReceiptDocRef {
  id: string;
  path: string;
  collection(name: string): {
    doc(id: string): ReceiptDocRef;
    limit(n: number): ReceiptQuery;
  };
}

export interface ReceiptTx {
  get(ref: ReceiptDocRef): Promise<ReceiptDocSnapshot>;
  getQuery(query: ReceiptQuery): Promise<ReceiptQuerySnapshot>;
  set(ref: ReceiptDocRef, data: Record<string, unknown>): void;
  update(ref: ReceiptDocRef, data: Record<string, unknown>): void;
  delete(ref: ReceiptDocRef): void;
}

export interface ReceiptDbAdapter {
  doc(path: string): ReceiptDocRef;
  getDoc(path: string): Promise<ReceiptDocSnapshot>;
  queryCollection(
    collectionPath: string,
    whereField: string,
    whereValue: string,
    limitCount: number
  ): Promise<ReceiptDocSnapshot[]>;
  listSubcollection(parentDocPath: string, subcollection: string, limitCount: number): Promise<ReceiptDocSnapshot[]>;
  runTransaction<T>(fn: (tx: ReceiptTx) => Promise<T>): Promise<T>;
  now(): unknown;
  toIsoString(value: unknown): string;
}

export class CheckoutError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isFirestoreCredentialOrIamError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: unknown })?.code;
  return (
    code === 7 ||
    code === 16 ||
    code === 'permission-denied' ||
    code === 'unauthenticated' ||
    /PERMISSION_DENIED|UNAUTHENTICATED|default credentials|Could not load the default credentials|insufficient permissions/i.test(
      msg
    )
  );
}

function generateServerTrackingCode(): string {
  return String(crypto.randomInt(1000000000, 9999999999));
}

export function deriveIdempotentReceiptId(uid: string, requestId: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${uid}:${requestId}`)
    .digest('hex')
    .slice(0, 32);
  return `rcp_${hash}`;
}

export function generateReceiptDisplayNumber(
  receiptId: string,
  trackingCode: string,
  date: Date = new Date()
): string {
  let yymmdd = '';
  try {
    const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
      year: '2-digit',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'Asia/Tehran',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '';
    const m = parts.find((p) => p.type === 'month')?.value ?? '';
    const d = parts.find((p) => p.type === 'day')?.value ?? '';
    if (/^\d{2}$/.test(y) && /^\d{2}$/.test(m) && /^\d{2}$/.test(d)) {
      yymmdd = `${y}${m}${d}`;
    }
  } catch {
    // Fallback to Gregorian YYMMDD below
  }
  if (!yymmdd) {
    const y = String(date.getFullYear()).slice(2);
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    yymmdd = `${y}${m}${d}`;
  }
  const hexSeed = parseInt(receiptId.replace(/^rcp_/, '').slice(0, 8), 16);
  const fallbackSeed = Number(trackingCode.slice(-5)) || 0;
  const seed = Number.isFinite(hexSeed) && hexSeed > 0 ? hexSeed : fallbackSeed;
  const suffix = String((seed % 90000) + 10000);
  return `SP-${yymmdd}-${suffix}`;
}

export interface ReceiptRouterDeps {
  db?: ReceiptDbAdapter;
  getDbForCaller?: (caller: ReceiptCaller) => ReceiptDbAdapter | null;
  resolveCaller: (req: Request) => Promise<ReceiptCaller | null>;
  bootstrappedAdminEmail: string;
  maxDistinctItems?: number;
}

export function createReceiptRouter(deps: ReceiptRouterDeps): Router {
  const { bootstrappedAdminEmail } = deps;
  const router = express.Router();

  function resolveDb(caller: ReceiptCaller): ReceiptDbAdapter | null {
    if (deps.getDbForCaller) return deps.getDbForCaller(caller);
    return deps.db ?? null;
  }

  function formatReceiptResponse(
    activeDb: ReceiptDbAdapter,
    data: Record<string, unknown>,
    items: Array<{
      quantity: number;
      product: {
        barcode: string;
        name: string;
        brand: string;
        category: string;
        unit: string;
        price: number;
      };
    }> = []
  ) {
    const idStr = String(data.id);
    const trackingStr = String(data.trackingCode);
    const createdAtIso = activeDb.toIsoString(data.createdAt);
    const receiptNumber =
      typeof data.receiptNumber === 'string' && data.receiptNumber.trim()
        ? data.receiptNumber.trim()
        : generateReceiptDisplayNumber(idStr, trackingStr, new Date(createdAtIso));

    return {
      id: idStr,
      receiptNumber,
      requestId: typeof data.requestId === 'string' ? data.requestId : undefined,
      ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
      ownerEmail: typeof data.ownerEmail === 'string' ? data.ownerEmail : undefined,
      ownerPhone: typeof data.ownerPhone === 'string' ? data.ownerPhone : undefined,
      trackingCode: trackingStr,
      terminalId: String(data.terminalId),
      storeName: String(data.storeName),
      createdAt: createdAtIso,
      itemCount:
        typeof data.itemCount === 'number' && Number.isFinite(data.itemCount)
          ? data.itemCount
          : items.reduce((s, i) => s + i.quantity, 0),
      items,
      subtotal: Number(data.subtotal) || 0,
      discountCode: typeof data.discountCode === 'string' ? data.discountCode : undefined,
      discountAmount: Number(data.discountAmount) || 0,
      vatEnabled: Boolean(data.vatEnabled),
      vatAmount: Number(data.vatAmount) || 0,
      total: Number(data.total) || 0,
      paymentMethod:
        data.paymentMethod === 'card' || data.paymentMethod === 'wallet' || data.paymentMethod === 'qr'
          ? data.paymentMethod
          : 'card',
      paymentLabel: String(data.paymentLabel || 'پرداخت'),
      status: data.status === 'refunded' ? 'refunded' : 'paid',
      isCloudSynced: true,
    };
  }

  function mapStoredItem(d: ReceiptDocSnapshot) {
    const data = d.data() || {};
    return {
      quantity: Number(data.quantity) || 1,
      product: {
        barcode: String(data.barcode ?? d.id),
        name: String(data.name ?? ''),
        brand: String(data.brand ?? ''),
        category: 'سایر',
        unit: String(data.unit ?? '۱ عدد'),
        price: Number(data.price) || 0,
      },
    };
  }

  // Fetch authenticated buyer's Firestore receipts
  router.get('/api/receipts', async (req: Request, res: Response) => {
    const caller = await deps.resolveCaller(req);
    if (!caller) {
      res.status(401).json({ ok: false, error: 'نشست کاربری نامعتبر یا منقضی شده است.' });
      return;
    }
    if (caller.authType === 'firebase' && !caller.emailVerified && !caller.phone) {
      res.status(403).json({ ok: false, error: 'حساب گوگل شما باید تأیید شده باشد.' });
      return;
    }

    const db = resolveDb(caller);
    if (!db) {
      res.status(403).json({
        ok: false,
        code: 'GOOGLE_AUTH_REQUIRED',
        error: 'برای دریافت رسیدهای ابری، لطفاً با حساب گوگل خود وارد شوید.',
      });
      return;
    }

    try {
      const docs = await db.queryCollection('receipts', 'ownerId', caller.uid, 50);
      const receipts = docs
        .map((d) => formatReceiptResponse(db, d.data() || {}))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

      res.json({ ok: true, receipts });
    } catch (err) {
      console.error('GET /api/receipts error:', err);
      if (isFirestoreCredentialOrIamError(err)) {
        res.status(403).json({
          ok: false,
          error: 'دسترسی خواندن رسیدها در Firestore مجاز نیست.',
        });
        return;
      }
      res.status(500).json({ ok: false, error: 'خطا در دریافت رسیدها از سرور.' });
    }
  });

  // Fetch line items for a specific receipt owned by the authenticated caller (or admin)
  router.get('/api/receipts/:receiptId/items', async (req: Request, res: Response) => {
    const caller = await deps.resolveCaller(req);
    if (!caller) {
      res.status(401).json({ ok: false, error: 'نشست کاربری نامعتبر یا منقضی شده است.' });
      return;
    }
    if (caller.authType === 'firebase' && !caller.emailVerified && !caller.phone) {
      res.status(403).json({ ok: false, error: 'حساب کاربری باید تأیید شده باشد.' });
      return;
    }

    const db = resolveDb(caller);
    if (!db) {
      res.status(403).json({
        ok: false,
        code: 'GOOGLE_AUTH_REQUIRED',
        error: 'برای مشاهده جزئیات رسید، لطفاً با حساب گوگل وارد شوید.',
      });
      return;
    }

    const receiptId = String(req.params.receiptId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(receiptId)) {
      res.status(400).json({ ok: false, error: 'شناسه رسید معتبر نیست.' });
      return;
    }

    try {
      const receiptSnap = await db.getDoc(`receipts/${receiptId}`);
      if (!receiptSnap.exists) {
        res.status(404).json({ ok: false, error: 'رسید مورد نظر پیدا نشد.' });
        return;
      }
      const receiptData = receiptSnap.data() || {};
      let authorized = receiptData.ownerId === caller.uid;
      if (!authorized && caller.authType === 'firebase' && caller.emailVerified) {
        if (caller.email?.toLowerCase() === bootstrappedAdminEmail.toLowerCase()) {
          authorized = true;
        } else {
          const adminDoc = await db.getDoc(`admins/${caller.uid}`);
          authorized = adminDoc.exists;
        }
      }
      if (!authorized) {
        res.status(403).json({ ok: false, error: 'شما مجاز به مشاهده اقلام این رسید نیستید.' });
        return;
      }

      const itemDocs = await db.listSubcollection(`receipts/${receiptId}`, 'items', 100);
      const items = itemDocs.map(mapStoredItem);

      res.json({ ok: true, items });
    } catch (err) {
      console.error('GET /api/receipts/:receiptId/items error:', err);
      if (isFirestoreCredentialOrIamError(err)) {
        res.status(403).json({
          ok: false,
          error: 'دسترسی مشاهده اقلام این رسید در Firestore مجاز نیست.',
        });
        return;
      }
      res.status(500).json({ ok: false, error: 'خطا در دریافت اقلام رسید.' });
    }
  });

  // Authoritative transactional checkout endpoint
  // Reads ONLY { requestId, items: [{ barcode, quantity }], discountCode, paymentMethod }.
  // Any client-supplied pricing/total/vatEnabled/owner fields are strictly ignored.
  router.post('/api/receipts', async (req: Request, res: Response) => {
    const caller = await deps.resolveCaller(req);
    if (!caller) {
      res.status(401).json({
        ok: false,
        error: 'برای تکمیل خرید و صدور رسید ابتدا وارد حساب کاربری خود شوید.',
      });
      return;
    }
    if (caller.authType === 'firebase' && !caller.emailVerified && !caller.phone) {
      res.status(403).json({
        ok: false,
        error: 'حساب گوگل شما باید تأیید شده باشد.',
      });
      return;
    }

    const db = resolveDb(caller);
    if (!db) {
      res.status(403).json({
        ok: false,
        code: 'GOOGLE_AUTH_REQUIRED',
        error: 'برای ثبت خرید و صدور رسید ابری، لطفاً با حساب گوگل وارد شوید.',
      });
      return;
    }

    const rawBody = req.body as unknown;
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      res.status(400).json({ ok: false, error: 'ساختار درخواست نامعتبر است.' });
      return;
    }

    // Strict field extraction: ONLY read requestId, items, discountCode, vatEnabled, paymentMethod.
    // All tampered fields (price, subtotal, discountAmount, vatAmount, total, ownerId, etc.) are ignored.
    const bodyObj = rawBody as Record<string, unknown>;
    const rawRequestId = typeof bodyObj.requestId === 'string' ? bodyObj.requestId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(rawRequestId)) {
      res.status(400).json({ ok: false, error: 'شناسه یکتای درخواست (requestId) الزامی و باید معتبر باشد.' });
      return;
    }
    const requestId = rawRequestId;

    const rawMethod = bodyObj.paymentMethod;
    if (rawMethod !== 'card' && rawMethod !== 'wallet' && rawMethod !== 'qr') {
      res.status(400).json({ ok: false, error: 'روش پرداخت انتخاب‌شده معتبر نیست.' });
      return;
    }
    const paymentMethod = rawMethod;
    const paymentLabel =
      paymentMethod === 'card'
        ? 'پرداخت اینترنتی شتاب'
        : paymentMethod === 'wallet'
          ? 'کیف پول اسکن‌پی'
          : 'پرداخت با QR بانکی';

    let discountCodeClean: string | undefined;
    if (bodyObj.discountCode !== undefined && bodyObj.discountCode !== null && bodyObj.discountCode !== '') {
      if (typeof bodyObj.discountCode !== 'string') {
        res.status(400).json({ ok: false, error: 'فرمت کد تخفیف نامعتبر است.' });
        return;
      }
      const normalized = bodyObj.discountCode.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{2,32}$/.test(normalized)) {
        res.status(400).json({ ok: false, error: 'کد تخفیف واردشده معتبر نیست.' });
        return;
      }
      discountCodeClean = normalized;
    }

    if (!Array.isArray(bodyObj.items) || bodyObj.items.length < 1 || bodyObj.items.length > 100) {
      res.status(400).json({ ok: false, error: 'سبد خرید باید بین ۱ تا ۱۰۰ ردیف کالا داشته باشد.' });
      return;
    }

    const qtyByBarcode = new Map<string, number>();
    for (const rawItem of bodyObj.items) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        res.status(400).json({ ok: false, error: 'ساختار ردیف کالا نامعتبر است.' });
        return;
      }
      const itemObj = rawItem as Record<string, unknown>;
      // Extract ONLY barcode & quantity; ignore any tampered price/lineTotal/etc.
      const barcode = typeof itemObj.barcode === 'string' ? itemObj.barcode.trim() : '';
      const quantity = itemObj.quantity;
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(barcode)) {
        res.status(400).json({ ok: false, error: 'بارکد کالا نامعتبر است.' });
        return;
      }
      if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
        res.status(400).json({ ok: false, error: 'تعداد هر کالا باید عدد صحیح بین ۱ تا ۵۰۰ باشد.' });
        return;
      }
      const mergedQty = (qtyByBarcode.get(barcode) ?? 0) + quantity;
      if (mergedQty > 500) {
        res.status(400).json({ ok: false, error: 'حداکثر تعداد مجاز هر کالا در یک رسید ۵۰۰ عدد است.' });
        return;
      }
      qtyByBarcode.set(barcode, mergedQty);
    }

    const orderedBarcodes = Array.from(qtyByBarcode.keys());
    if (deps.maxDistinctItems && orderedBarcodes.length > deps.maxDistinctItems) {
      res.status(400).json({
        ok: false,
        error: `در هر تراکنش حداکثر ${deps.maxDistinctItems} قلم کالای متفاوت قابل ثبت است. لطفاً سبد را در دو مرحله تسویه کنید.`,
      });
      return;
    }
    const receiptId = deriveIdempotentReceiptId(caller.uid, requestId);

    try {
      const txResult = await db.runTransaction(async (tx) => {
        const receiptRef = db.doc(`receipts/${receiptId}`);
        const walletRef =
          paymentMethod === 'wallet'
            ? db.doc(`users/${caller.uid}/private/info`)
            : null;

        // Check idempotency inside the same transaction before any mutations
        const existingReceiptSnap = await tx.get(receiptRef);
        if (existingReceiptSnap.exists) {
          const existingData = existingReceiptSnap.data() || {};
          if (existingData.ownerId !== caller.uid) {
            throw new CheckoutError(409, 'تضاد در شناسه یکتای تراکنش رخ داد.');
          }
          const [existingItemsSnap, walletSnap] = await Promise.all([
            tx.getQuery(receiptRef.collection('items').limit(100)),
            walletRef ? tx.get(walletRef) : Promise.resolve(null),
          ]);
          const existingItems = existingItemsSnap.docs.map(mapStoredItem);
          const currentWallet =
            walletSnap && walletSnap.exists
              ? Number(walletSnap.data()?.walletBalance ?? 0)
              : undefined;
          return {
            deduplicated: true,
            receipt: formatReceiptResponse(db, existingData, existingItems),
            walletBalance:
              currentWallet !== undefined && Number.isFinite(currentWallet)
                ? Math.max(0, Math.round(currentWallet))
                : undefined,
          };
        }

        // Phase 1: All Firestore reads before any writes
        const settingsRef = db.doc('storeSettings/general');
        const productRefs = orderedBarcodes.map((bc) => db.doc(`products/${bc}`));
        const promoRef = discountCodeClean ? db.doc(`promoCodes/${discountCodeClean}`) : null;

        const [settingsSnap, productSnaps, promoSnap, walletSnap] = await Promise.all([
          tx.get(settingsRef),
          Promise.all(productRefs.map((ref) => tx.get(ref))),
          promoRef ? tx.get(promoRef) : Promise.resolve(null),
          walletRef ? tx.get(walletRef) : Promise.resolve(null),
        ]);

        // Phase 2: Authoritative validation & server-side pricing computation
        const settingsData = settingsSnap.exists ? settingsSnap.data() : undefined;

        const storeName =
          typeof settingsData?.storeName === 'string' && settingsData.storeName.trim()
            ? settingsData.storeName.trim().slice(0, 100)
            : 'فروشگاه اسکن‌پی';
        const terminalId =
          typeof settingsData?.terminalId === 'string' && settingsData.terminalId.trim()
            ? settingsData.terminalId.trim().slice(0, 32)
            : 'POS-4821';
        const vatEnabled = settingsData ? Boolean(settingsData.defaultVatEnabled) : true;
        const rawVatPercent = Number(settingsData?.vatPercent);
        const vatPercent =
          settingsData && Number.isFinite(rawVatPercent)
            ? Math.max(0, Math.min(30, rawVatPercent))
            : 10;

        let subtotal = 0;
        let itemCount = 0;

        const verifiedLines: Array<{
          ref: ReceiptDocRef;
          barcode: string;
          name: string;
          brand: string;
          category: string;
          unit: string;
          price: number;
          quantity: number;
          lineTotal: number;
          currentStock: number;
        }> = [];

        for (let idx = 0; idx < orderedBarcodes.length; idx += 1) {
          const bc = orderedBarcodes[idx];
          const snap = productSnaps[idx];
          const qty = qtyByBarcode.get(bc)!;

          if (!snap.exists) {
            throw new CheckoutError(400, `کالا با بارکد ${bc} در دیتابیس فروشگاه وجود ندارد.`);
          }
          const pData = snap.data() || {};
          const name =
            typeof pData.name === 'string' && pData.name.trim()
              ? pData.name.trim().slice(0, 120)
              : bc;
          if (pData.isActive !== true) {
            throw new CheckoutError(400, `کالای «${name}» در حال حاضر فعال نیست.`);
          }

          const price = Math.round(Number(pData.price));
          const currentStock = Math.round(Number(pData.stock));
          if (!Number.isFinite(price) || price <= 0) {
            throw new CheckoutError(400, `قیمت ثبت‌شده برای «${name}» نامعتبر است.`);
          }
          if (!Number.isFinite(currentStock) || currentStock < qty) {
            throw new CheckoutError(
              400,
              `موجودی انبار برای «${name}» کافی نیست (موجودی فعلی: ${Number.isFinite(currentStock) ? Math.max(0, currentStock) : 0}).`
            );
          }

          const brand =
            typeof pData.brand === 'string' && pData.brand.trim()
              ? pData.brand.trim().slice(0, 80)
              : 'متفرقه';
          const unit =
            typeof pData.unit === 'string' && pData.unit.trim()
              ? pData.unit.trim().slice(0, 40)
              : '۱ عدد';
          const category =
            typeof pData.category === 'string' && pData.category.trim()
              ? pData.category.trim().slice(0, 40)
              : 'سایر';
          const lineTotal = price * qty;

          subtotal += lineTotal;
          itemCount += qty;
          verifiedLines.push({
            ref: productRefs[idx],
            barcode: bc,
            name,
            brand,
            category,
            unit,
            price,
            quantity: qty,
            lineTotal,
            currentStock,
          });
        }

        if (itemCount < 1 || itemCount > 500) {
          throw new CheckoutError(400, 'مجموع تعداد اقلام سبد خرید باید بین ۱ تا ۵۰۰ باشد.');
        }

        let discountAmount = 0;
        let appliedDiscountCode: string | undefined;

        if (discountCodeClean) {
          if (!promoSnap || !promoSnap.exists) {
            throw new CheckoutError(400, 'کد تخفیف واردشده در سیستم وجود ندارد.');
          }
          const promoData = promoSnap.data() || {};
          if (promoData.isActive !== true) {
            throw new CheckoutError(400, 'این کد تخفیف در حال حاضر غیرفعال است.');
          }
          const minTotal = Math.max(0, Math.round(Number(promoData.minTotal) || 0));
          if (subtotal < minTotal) {
            throw new CheckoutError(
              400,
              `حداقل مبلغ خرید برای اعمال کد ${discountCodeClean}، ${minTotal.toLocaleString('fa-IR')} تومان است.`
            );
          }
          const promoValue = Number(promoData.value);
          if (promoData.type === 'percent' && Number.isFinite(promoValue) && promoValue > 0 && promoValue <= 100) {
            discountAmount = Math.round((subtotal * promoValue) / 100);
          } else if (promoData.type === 'fixed' && Number.isFinite(promoValue) && promoValue > 0) {
            discountAmount = Math.min(Math.round(promoValue), subtotal);
          } else {
            throw new CheckoutError(400, 'تنظیمات کد تخفیف نامعتبر است.');
          }
          discountAmount = Math.max(0, Math.min(subtotal, discountAmount));
          appliedDiscountCode = discountCodeClean;
        }

        const taxableAmount = Math.max(0, subtotal - discountAmount);
        const vatAmount = vatEnabled ? Math.round((taxableAmount * vatPercent) / 100) : 0;
        const total = taxableAmount + vatAmount;

        let nextWalletBalance: number | undefined;
        let shouldUpdateWalletDoc = false;
        if (walletRef) {
          const walletExists = Boolean(walletSnap && walletSnap.exists);
          const currentWallet = walletExists
            ? Number(walletSnap!.data()?.walletBalance ?? 0)
            : 0;
          if (!Number.isFinite(currentWallet) || currentWallet < total) {
            throw new CheckoutError(400, 'موجودی کیف پول برای پرداخت این مبلغ کافی نیست.');
          }
          nextWalletBalance = Math.max(0, Math.round(currentWallet - total));
          shouldUpdateWalletDoc = walletExists;
        }

        // Phase 3: Atomic writes (decrement product stocks, deduct wallet balance, save receipt & items)
        const trackingCode = generateServerTrackingCode();
        const receiptNumber = generateReceiptDisplayNumber(receiptId, trackingCode);
        const nowTs = db.now();

        for (const line of verifiedLines) {
          tx.update(line.ref, {
            stock: line.currentStock - line.quantity,
            lastReceiptId: receiptId,
            updatedAt: nowTs,
            updatedBy: caller.uid,
          });
        }

        if (walletRef && shouldUpdateWalletDoc && nextWalletBalance !== undefined && total > 0) {
          tx.update(walletRef, {
            walletBalance: nextWalletBalance,
            updatedAt: nowTs,
          });
        }

        const receiptDocData: Record<string, unknown> = {
          id: receiptId,
          receiptNumber,
          requestId,
          ownerId: caller.uid,
          trackingCode,
          terminalId,
          storeName,
          itemCount,
          subtotal,
          discountAmount,
          vatEnabled,
          vatAmount,
          total,
          paymentMethod,
          paymentLabel,
          status: 'paid',
          createdAt: nowTs,
          updatedAt: nowTs,
        };
        if (caller.email) receiptDocData.ownerEmail = caller.email.slice(0, 120);
        if (caller.phone) receiptDocData.ownerPhone = caller.phone.slice(0, 24);
        if (appliedDiscountCode) receiptDocData.discountCode = appliedDiscountCode;

        tx.set(receiptRef, receiptDocData);

        for (const line of verifiedLines) {
          tx.set(receiptRef.collection('items').doc(line.barcode), {
            barcode: line.barcode,
            name: line.name,
            brand: line.brand,
            unit: line.unit,
            price: line.price,
            quantity: line.quantity,
            lineTotal: line.lineTotal,
          });
        }

        const responseItems = verifiedLines.map((line) => ({
          quantity: line.quantity,
          product: {
            barcode: line.barcode,
            name: line.name,
            brand: line.brand,
            category: line.category,
            unit: line.unit,
            price: line.price,
          },
        }));

        return {
          deduplicated: false,
          receipt: formatReceiptResponse(db, receiptDocData, responseItems),
          walletBalance: nextWalletBalance,
        };
      });

      res.status(txResult.deduplicated ? 200 : 201).json({
        ok: true,
        deduplicated: txResult.deduplicated,
        receipt: txResult.receipt,
        ...(txResult.walletBalance !== undefined ? { walletBalance: txResult.walletBalance } : {}),
      });
    } catch (err) {
      if (err instanceof CheckoutError) {
        res.status(err.status).json({ ok: false, error: err.message });
        return;
      }
      console.error('POST /api/receipts transaction error:', err);
      if (isFirestoreCredentialOrIamError(err)) {
        res.status(403).json({
          ok: false,
          error:
            'دسترسی ثبت تراکنش توسط قوانین Firestore رد شد. مطمئن شوید قوانین به‌روزرسانی شده‌اند و کالاها معتبر و دارای موجودی هستند.',
        });
        return;
      }
      res.status(500).json({ ok: false, error: 'ثبت تراکنش خرید با خطا مواجه شد. لطفاً دوباره تلاش کنید.' });
    }
  });

  return router;
}
