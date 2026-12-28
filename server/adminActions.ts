import crypto from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import {
  CheckoutError,
  isFirestoreCredentialOrIamError,
  type ReceiptCaller,
  type ReceiptDbAdapter,
  type ReceiptTx,
} from './receiptCheckout.ts';

export type StaffRole = 'bootstrapped_admin' | 'admin' | 'staff';

const BARCODE_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const PROMO_REGEX = /^[A-Z0-9_-]{2,32}$/;
const SKU_REGEX = /^[a-zA-Z0-9_-]{0,40}$/;

export const VALID_CATEGORIES = [
  'لبنیات',
  'نوشیدنی',
  'خواربار',
  'تنقلات',
  'بهداشتی',
  'نان و صبحانه',
  'سایر',
] as const;

export type ValidCategory = (typeof VALID_CATEGORIES)[number];

export interface AdminRouterDeps {
  db?: ReceiptDbAdapter;
  getDbForCaller?: (caller: ReceiptCaller) => ReceiptDbAdapter | null;
  resolveCaller: (req: Request) => Promise<ReceiptCaller | null>;
  bootstrappedAdminEmail: string;
}

function makeAuditLogId(): string {
  return `log_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

function writeAuditLogInTx(
  tx: ReceiptTx,
  db: ReceiptDbAdapter,
  actor: ReceiptCaller,
  action:
    | 'product_create'
    | 'product_update'
    | 'product_delete'
    | 'promo_create'
    | 'promo_update'
    | 'promo_delete'
    | 'receipt_refund'
    | 'role_grant'
    | 'role_revoke'
    | 'settings_update'
    | 'seed_catalog',
  targetType: 'product' | 'promo' | 'receipt' | 'role' | 'settings' | 'catalog',
  targetId: string,
  summary: string,
  nowTs: unknown
): void {
  const logId = makeAuditLogId();
  tx.set(db.doc(`auditLogs/${logId}`), {
    actorId: actor.uid,
    actorEmail: (actor.email || 'admin@scanpay.local').slice(0, 120),
    action,
    targetType,
    targetId: targetId.slice(0, 128),
    summary: summary.slice(0, 240),
    createdAt: nowTs,
  });
}

function validateProductFields(raw: Record<string, unknown>): {
  barcode: string;
  name: string;
  brand: string;
  category: ValidCategory;
  unit: string;
  price: number;
  stock: number;
  sku: string;
  description: string;
  isActive: boolean;
} {
  const barcode = typeof raw.barcode === 'string' ? raw.barcode.trim() : '';
  if (!BARCODE_REGEX.test(barcode)) {
    throw new CheckoutError(400, 'بارکد باید بین ۱ تا ۶۴ کاراکتر انگلیسی، عدد، خط تیره یا زیرخط باشد.');
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 120) {
    throw new CheckoutError(400, 'نام کالا باید بین ۱ تا ۱۲۰ کاراکتر باشد.');
  }
  const brand = typeof raw.brand === 'string' && raw.brand.trim() ? raw.brand.trim() : 'متفرقه';
  if (brand.length > 80) {
    throw new CheckoutError(400, 'نام برند نباید بیشتر از ۸۰ کاراکتر باشد.');
  }
  const categoryRaw = typeof raw.category === 'string' ? raw.category.trim() : 'سایر';
  if (!VALID_CATEGORIES.includes(categoryRaw as ValidCategory)) {
    throw new CheckoutError(400, 'دسته‌بندی انتخاب‌شده معتبر نیست.');
  }
  const category = categoryRaw as ValidCategory;
  const unit = typeof raw.unit === 'string' && raw.unit.trim() ? raw.unit.trim() : '۱ عدد';
  if (unit.length > 40) {
    throw new CheckoutError(400, 'واحد کالا نباید بیشتر از ۴۰ کاراکتر باشد.');
  }
  const price = Math.round(Number(raw.price));
  if (!Number.isFinite(price) || price <= 0 || price > 1_000_000_000) {
    throw new CheckoutError(400, 'قیمت باید عددی بین ۱ تا ۱٬۰۰۰٬۰۰۰٬۰۰۰ تومان باشد.');
  }
  const stock = Math.round(Number(raw.stock));
  if (!Number.isFinite(stock) || stock < 0 || stock > 1_000_000) {
    throw new CheckoutError(400, 'موجودی انبار باید عددی بین ۰ تا ۱٬۰۰۰٬۰۰۰ باشد.');
  }
  const sku = typeof raw.sku === 'string' ? raw.sku.trim() : '';
  if (!SKU_REGEX.test(sku)) {
    throw new CheckoutError(400, 'کد SKU فقط می‌تواند شامل حروف انگلیسی، عدد، - و _ (حداکثر ۴۰ کاراکتر) باشد.');
  }
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  if (description.length > 400) {
    throw new CheckoutError(400, 'توضیحات کالا نباید بیشتر از ۴۰۰ کاراکتر باشد.');
  }
  const isActive = raw.isActive === undefined ? true : Boolean(raw.isActive);

  return {
    barcode,
    name: name.slice(0, 120),
    brand: brand.slice(0, 80),
    category,
    unit: unit.slice(0, 40),
    price,
    stock,
    sku: sku.slice(0, 40),
    description: description.slice(0, 400),
    isActive,
  };
}

export function createAdminActionsRouter(deps: AdminRouterDeps): Router {
  const { resolveCaller, bootstrappedAdminEmail } = deps;
  const router = express.Router();

  function resolveDb(caller: ReceiptCaller): ReceiptDbAdapter | null {
    if (deps.getDbForCaller) return deps.getDbForCaller(caller);
    return deps.db ?? null;
  }

  async function requireVerifiedStaffOrAdmin(
    req: Request,
    res: Response
  ): Promise<{ caller: ReceiptCaller; role: StaffRole; db: ReceiptDbAdapter } | null> {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ ok: false, error: 'برای انجام این عملیات ابتدا وارد حساب کاربری خود شوید.' });
      return null;
    }
    if (caller.authType !== 'firebase' || !caller.emailVerified) {
      res.status(403).json({ ok: false, error: 'نیاز به حساب گوگل تأییدشده است.' });
      return null;
    }
    const db = resolveDb(caller);
    if (!db) {
      res.status(503).json({ ok: false, error: 'پیکربندی دیتابیس سرور کامل نیست.' });
      return null;
    }

    if (caller.email?.toLowerCase() === bootstrappedAdminEmail.toLowerCase()) {
      return { caller, role: 'bootstrapped_admin', db };
    }
    try {
      const [adminDoc, staffDoc] = await Promise.all([
        db.getDoc(`admins/${caller.uid}`),
        db.getDoc(`staff/${caller.uid}`),
      ]);
      if (adminDoc.exists) return { caller, role: 'admin', db };
      if (staffDoc.exists) return { caller, role: 'staff', db };
      res.status(403).json({ ok: false, error: 'شما سطح دسترسی لازم برای این عملیات را ندارید.' });
      return null;
    } catch (err) {
      if (isFirestoreCredentialOrIamError(err)) {
        res.status(403).json({
          ok: false,
          error: 'دسترسی بررسی نقش کاربری در Firestore مجاز نیست.',
        });
        return null;
      }
      res.status(500).json({ ok: false, error: 'خطا در بررسی سطح دسترسی.' });
      return null;
    }
  }

  async function requireAdmin(
    req: Request,
    res: Response
  ): Promise<{ caller: ReceiptCaller; role: 'bootstrapped_admin' | 'admin'; db: ReceiptDbAdapter } | null> {
    const auth = await requireVerifiedStaffOrAdmin(req, res);
    if (!auth) return null;
    if (auth.role === 'staff') {
      res.status(403).json({ ok: false, error: 'این عملیات فقط برای مدیر فروشگاه مجاز است.' });
      return null;
    }
    return { caller: auth.caller, role: auth.role, db: auth.db };
  }

  function handleActionError(err: unknown, res: Response, fallbackMsg: string): void {
    if (err instanceof CheckoutError) {
      res.status(err.status).json({ ok: false, error: err.message });
      return;
    }
    console.error(fallbackMsg, err);
    if (isFirestoreCredentialOrIamError(err)) {
      res.status(403).json({
        ok: false,
        error: 'دسترسی اجرای این عملیات در قوانین Firestore رد شد.',
      });
      return;
    }
    res.status(500).json({ ok: false, error: fallbackMsg });
  }

  // -------------------------------------------------------------------------
  // 1. Transactional Admin Refund (status -> refunded, restore stock, refund wallet once, write auditLog)
  // -------------------------------------------------------------------------
  router.post('/api/admin/receipts/:receiptId/refund', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const receiptId = String(req.params.receiptId || '').trim();
    if (!ID_REGEX.test(receiptId)) {
      res.status(400).json({ ok: false, error: 'شناسه رسید معتبر نیست.' });
      return;
    }

    try {
      const result = await db.runTransaction(async (tx) => {
        const receiptRef = db.doc(`receipts/${receiptId}`);
        const receiptSnap = await tx.get(receiptRef);
        if (!receiptSnap.exists) {
          throw new CheckoutError(404, 'رسید مورد نظر پیدا نشد.');
        }

        const receiptData = receiptSnap.data() || {};
        if (receiptData.status === 'refunded') {
          throw new CheckoutError(409, 'این رسید قبلاً مرجوع شده است و امکان مرجوعی مجدد وجود ندارد.');
        }
        if (receiptData.status !== 'paid') {
          throw new CheckoutError(400, 'وضعیت این رسید برای مرجوعی معتبر نیست.');
        }

        const itemsSnap = await tx.getQuery(receiptRef.collection('items').limit(100));
        const itemLines = itemsSnap.docs.map((d) => {
          const data = d.data() || {};
          const barcode = typeof data.barcode === 'string' && data.barcode.trim() ? data.barcode.trim() : d.id;
          const quantity = Math.max(0, Math.round(Number(data.quantity) || 0));
          return { barcode, quantity };
        }).filter((line) => line.barcode && line.quantity > 0);

        const productRefs = itemLines.map((line) => db.doc(`products/${line.barcode}`));
        const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));

        const paymentMethod = receiptData.paymentMethod;
        const ownerId = typeof receiptData.ownerId === 'string' ? receiptData.ownerId.trim() : '';
        const receiptTotal = Math.max(0, Math.round(Number(receiptData.total) || 0));
        const shouldRefundWallet = paymentMethod === 'wallet' && ownerId.length > 0 && receiptTotal > 0;
        const walletRef = shouldRefundWallet ? db.doc(`users/${ownerId}/private/info`) : null;
        const walletSnap = walletRef ? await tx.get(walletRef) : null;

        const nowTs = db.now();

        tx.update(receiptRef, {
          status: 'refunded',
          updatedAt: nowTs,
        });

        let restoredUnits = 0;
        for (let idx = 0; idx < itemLines.length; idx += 1) {
          const line = itemLines[idx];
          const prodSnap = productSnaps[idx];
          if (!prodSnap.exists) continue;
          const prodData = prodSnap.data() || {};
          const currentStock = Math.max(0, Math.round(Number(prodData.stock) || 0));
          const nextStock = Math.min(1_000_000, currentStock + line.quantity);
          tx.update(productRefs[idx], {
            stock: nextStock,
            updatedAt: nowTs,
            updatedBy: auth.caller.uid,
          });
          restoredUnits += line.quantity;
        }

        let newWalletBalance: number | undefined;
        if (walletRef && shouldRefundWallet) {
          if (walletSnap && walletSnap.exists) {
            const currentWallet = Math.max(0, Math.round(Number(walletSnap.data()?.walletBalance) || 0));
            newWalletBalance = Math.min(100_000_000, currentWallet + receiptTotal);
            tx.update(walletRef, {
              walletBalance: newWalletBalance,
              updatedAt: nowTs,
            });
          } else {
            newWalletBalance = Math.min(100_000_000, receiptTotal);
            tx.set(walletRef, {
              userId: ownerId,
              displayName: 'کاربر اسکن‌پی',
              walletBalance: newWalletBalance,
              updatedAt: nowTs,
            });
          }
        }

        const walletNote = shouldRefundWallet
          ? ` و بازگشت ${receiptTotal.toLocaleString('fa-IR')} تومان به کیف پول`
          : '';
        writeAuditLogInTx(
          tx,
          db,
          auth.caller,
          'receipt_refund',
          'receipt',
          receiptId,
          `مرجوعی رسید ${receiptId} (بازگشت ${restoredUnits} عدد موجودی انبار${walletNote})`,
          nowTs
        );

        return {
          receiptId,
          status: 'refunded' as const,
          restoredUnits,
          walletRefundedAmount: shouldRefundWallet ? receiptTotal : 0,
          newWalletBalance,
        };
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      handleActionError(err, res, 'ثبت مرجوعی با خطا مواجه شد.');
    }
  });

  // -------------------------------------------------------------------------
  // 2. Products CRUD & RBAC (Admin: create/price/bulk/delete; Staff: stock only)
  // -------------------------------------------------------------------------
  router.post('/api/admin/products', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const raw = req.body as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(400).json({ ok: false, error: 'ساختار درخواست نامعتبر است.' });
      return;
    }

    try {
      const product = validateProductFields(raw);
      await db.runTransaction(async (tx) => {
        const ref = db.doc(`products/${product.barcode}`);
        const existing = await tx.get(ref);
        if (existing.exists) {
          throw new CheckoutError(409, `کالایی با بارکد ${product.barcode} از قبل وجود دارد.`);
        }
        const nowTs = db.now();
        tx.set(ref, {
          ...product,
          createdBy: auth.caller.uid,
          updatedBy: auth.caller.uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        });
        writeAuditLogInTx(
          tx,
          db,
          auth.caller,
          'product_create',
          'product',
          product.barcode,
          `تعریف کالای جدید: ${product.name} (قیمت ${product.price} تومان · موجودی ${product.stock})`,
          nowTs
        );
      });

      res.status(201).json({ ok: true, product });
    } catch (err) {
      handleActionError(err, res, 'ثبت کالای جدید با خطا مواجه شد.');
    }
  });

  router.patch('/api/admin/products/:barcode', async (req: Request, res: Response) => {
    const auth = await requireVerifiedStaffOrAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const barcode = String(req.params.barcode || '').trim();
    if (!BARCODE_REGEX.test(barcode)) {
      res.status(400).json({ ok: false, error: 'بارکد کالا معتبر نیست.' });
      return;
    }

    const raw = req.body as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(400).json({ ok: false, error: 'ساختار درخواست نامعتبر است.' });
      return;
    }

    try {
      const isAdminCaller = auth.role === 'admin' || auth.role === 'bootstrapped_admin';

      const updated = await db.runTransaction(async (tx) => {
        const ref = db.doc(`products/${barcode}`);
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new CheckoutError(404, 'کالای مورد نظر پیدا نشد.');
        }

        const existing = snap.data() || {};
        const oldPrice = Math.round(Number(existing.price) || 0);
        const oldStock = Math.round(Number(existing.stock) || 0);
        const nowTs = db.now();

        if (!isAdminCaller) {
          // Staff may ONLY change stock. Any attempt to set or change price or other fields is rejected.
          if ('price' in raw && Math.round(Number(raw.price)) !== oldPrice) {
            throw new CheckoutError(403, 'فقط مدیر فروشگاه مجاز به تغییر قیمت کالا است.');
          }
          const restrictedKeys = ['name', 'brand', 'category', 'unit', 'sku', 'description', 'isActive'] as const;
          for (const key of restrictedKeys) {
            if (key in raw && raw[key] !== existing[key]) {
              throw new CheckoutError(403, 'اپراتور (Staff) فقط مجاز به تغییر موجودی انبار است.');
            }
          }
          if (!('stock' in raw)) {
            throw new CheckoutError(400, 'مقدار موجودی (stock) الزامی است.');
          }
          const nextStock = Math.round(Number(raw.stock));
          if (!Number.isFinite(nextStock) || nextStock < 0 || nextStock > 1_000_000) {
            throw new CheckoutError(400, 'موجودی انبار باید عددی بین ۰ تا ۱٬۰۰۰٬۰۰۰ باشد.');
          }

          tx.update(ref, {
            stock: nextStock,
            updatedBy: auth.caller.uid,
            updatedAt: nowTs,
          });

          const productName = typeof existing.name === 'string' ? existing.name : barcode;
          writeAuditLogInTx(
            tx,
            db,
            auth.caller,
            'product_update',
            'product',
            barcode,
            `تغییر موجودی انبار ${productName}: از ${oldStock} به ${nextStock}`,
            nowTs
          );

          return {
            barcode,
            price: oldPrice,
            stock: nextStock,
          };
        }

        const merged = validateProductFields({
          barcode,
          name: raw.name !== undefined ? raw.name : existing.name,
          brand: raw.brand !== undefined ? raw.brand : existing.brand,
          category: raw.category !== undefined ? raw.category : existing.category,
          unit: raw.unit !== undefined ? raw.unit : existing.unit,
          price: raw.price !== undefined ? raw.price : existing.price,
          stock: raw.stock !== undefined ? raw.stock : existing.stock,
          sku: raw.sku !== undefined ? raw.sku : existing.sku,
          description: raw.description !== undefined ? raw.description : existing.description,
          isActive: raw.isActive !== undefined ? raw.isActive : existing.isActive,
        });

        tx.update(ref, {
          name: merged.name,
          brand: merged.brand,
          category: merged.category,
          unit: merged.unit,
          price: merged.price,
          stock: merged.stock,
          sku: merged.sku,
          description: merged.description,
          isActive: merged.isActive,
          updatedBy: auth.caller.uid,
          updatedAt: nowTs,
        });

        const priceChanged = merged.price !== oldPrice;
        const stockChanged = merged.stock !== oldStock;
        if (priceChanged) {
          writeAuditLogInTx(
            tx,
            db,
            auth.caller,
            'product_update',
            'product',
            barcode,
            `تغییر قیمت ${merged.name}: از ${oldPrice} به ${merged.price} تومان`,
            nowTs
          );
        }
        if (stockChanged) {
          writeAuditLogInTx(
            tx,
            db,
            auth.caller,
            'product_update',
            'product',
            barcode,
            `تغییر موجودی ${merged.name}: از ${oldStock} به ${merged.stock}`,
            nowTs
          );
        }
        if (!priceChanged && !stockChanged) {
          writeAuditLogInTx(
            tx,
            db,
            auth.caller,
            'product_update',
            'product',
            barcode,
            `ویرایش مشخصات کالا: ${merged.name}`,
            nowTs
          );
        }

        return merged;
      });

      res.json({ ok: true, product: updated });
    } catch (err) {
      handleActionError(err, res, 'ویرایش کالا با خطا مواجه شد.');
    }
  });

  router.post(
    '/api/admin/products/bulk',
    express.json({ limit: '2mb' }),
    async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const rawBody = req.body as { items?: unknown };
    if (!rawBody || !Array.isArray(rawBody.items) || rawBody.items.length === 0 || rawBody.items.length > 1000) {
      res.status(400).json({ ok: false, error: 'لیست کالاهای اکسل باید بین ۱ تا ۱۰۰۰ ردیف معتبر داشته باشد.' });
      return;
    }

    try {
      const validatedMap = new Map<string, ReturnType<typeof validateProductFields>>();
      for (let idx = 0; idx < rawBody.items.length; idx += 1) {
        const entry = rawBody.items[idx];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new CheckoutError(400, `ساختار ردیف شماره ${idx + 1} معتبر نیست.`);
        }
        try {
          const clean = validateProductFields(entry as Record<string, unknown>);
          validatedMap.set(clean.barcode, clean);
        } catch (rowErr) {
          const msg = rowErr instanceof CheckoutError ? rowErr.message : 'داده نامعتبر';
          throw new CheckoutError(400, `خطا در ردیف ${idx + 1}: ${msg}`);
        }
      }

      const items = Array.from(validatedMap.values());
      const CHUNK_SIZE = 80;
      let createdCount = 0;
      let updatedCount = 0;

      for (let offset = 0; offset < items.length; offset += CHUNK_SIZE) {
        const chunk = items.slice(offset, offset + CHUNK_SIZE);
        const chunkResult = await db.runTransaction(async (tx) => {
          const refs = chunk.map((it) => db.doc(`products/${it.barcode}`));
          const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
          const nowTs = db.now();
          let chunkCreated = 0;
          let chunkUpdated = 0;

          for (let i = 0; i < chunk.length; i += 1) {
            const item = chunk[i];
            const snap = snaps[i];
            if (snap.exists) {
              const existing = snap.data() || {};
              tx.update(refs[i], {
                name: item.name,
                brand: item.brand,
                category: item.category,
                unit: item.unit,
                price: item.price,
                stock: item.stock,
                sku: item.sku,
                description: item.description,
                isActive: item.isActive,
                updatedBy: auth.caller.uid,
                updatedAt: nowTs,
              });
              chunkUpdated += 1;
              const oldPrice = Math.round(Number(existing.price) || 0);
              const oldStock = Math.round(Number(existing.stock) || 0);
              if (oldPrice !== item.price || oldStock !== item.stock) {
                writeAuditLogInTx(
                  tx,
                  db,
                  auth.caller,
                  'product_update',
                  'product',
                  item.barcode,
                  `بروزرسانی گروهی اکسل (${item.name}): قیمت ${oldPrice}->${item.price}، موجودی ${oldStock}->${item.stock}`,
                  nowTs
                );
              }
            } else {
              tx.set(refs[i], {
                ...item,
                createdBy: auth.caller.uid,
                updatedBy: auth.caller.uid,
                createdAt: nowTs,
                updatedAt: nowTs,
              });
              chunkCreated += 1;
            }
          }

          writeAuditLogInTx(
            tx,
            db,
            auth.caller,
            'product_create',
            'catalog',
            'excel_bulk_import',
            `ورود گروهی اکسل: ${chunkCreated} کالای جدید و ${chunkUpdated} بروزرسانی`,
            nowTs
          );

          return { chunkCreated, chunkUpdated };
        });

        createdCount += chunkResult.chunkCreated;
        updatedCount += chunkResult.chunkUpdated;
      }

      res.status(201).json({
        ok: true,
        createdCount,
        updatedCount,
        totalProcessed: items.length,
      });
    } catch (err) {
      handleActionError(err, res, 'ورود گروهی کالاها با خطا مواجه شد.');
    }
    }
  );

  router.delete('/api/admin/products/:barcode', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const barcode = String(req.params.barcode || '').trim();
    if (!BARCODE_REGEX.test(barcode)) {
      res.status(400).json({ ok: false, error: 'بارکد کالا معتبر نیست.' });
      return;
    }

    try {
      await db.runTransaction(async (tx) => {
        const ref = db.doc(`products/${barcode}`);
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new CheckoutError(404, 'کالا برای حذف پیدا نشد.');
        }
        const name = typeof snap.data()?.name === 'string' ? snap.data()?.name : barcode;
        const nowTs = db.now();
        tx.delete(ref);
        writeAuditLogInTx(
          tx,
          db,
          auth.caller,
          'product_delete',
          'product',
          barcode,
          `حذف کالا: ${name}`,
          nowTs
        );
      });
      res.json({ ok: true });
    } catch (err) {
      handleActionError(err, res, 'حذف کالا با خطا مواجه شد.');
    }
  });

  router.post(
    '/api/admin/seed-catalog',
    express.json({ limit: '1mb' }),
    async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const rawBody = req.body as {
      products?: unknown;
      promos?: unknown;
      storeSettings?: Record<string, unknown>;
    };
    const rawProducts = Array.isArray(rawBody?.products) ? rawBody.products : [];
    const rawPromos = Array.isArray(rawBody?.promos) ? rawBody.promos : [];
    if (rawProducts.length === 0 || rawProducts.length > 200) {
      res.status(400).json({ ok: false, error: 'لیست اقلام اولیه معتبر نیست.' });
      return;
    }

    try {
      const cleanProducts = rawProducts.map((p) => validateProductFields(p as Record<string, unknown>));
      const validPromos = rawPromos
        .map((rawPromo) => {
          const pr = rawPromo as Record<string, unknown>;
          const code = typeof pr.code === 'string' ? pr.code.trim().toUpperCase() : '';
          if (!PROMO_REGEX.test(code)) return null;
          return {
            code,
            type: pr.type === 'fixed' ? 'fixed' : 'percent',
            value: Math.max(1, Math.round(Number(pr.value) || 10)),
            label: typeof pr.label === 'string' && pr.label.trim() ? pr.label.trim().slice(0, 80) : code,
            minTotal: Math.max(0, Math.round(Number(pr.minTotal) || 0)),
          };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);

      await db.runTransaction(async (tx) => {
        const prodRefs = cleanProducts.map((p) => db.doc(`products/${p.barcode}`));
        const promoRefs = validPromos.map((p) => db.doc(`promoCodes/${p.code}`));
        const [prodSnaps, promoSnaps] = await Promise.all([
          Promise.all(prodRefs.map((ref) => tx.get(ref))),
          Promise.all(promoRefs.map((ref) => tx.get(ref))),
        ]);

        const nowTs = db.now();
        for (let i = 0; i < cleanProducts.length; i += 1) {
          const prod = cleanProducts[i];
          if (prodSnaps[i].exists) {
            tx.update(prodRefs[i], {
              name: prod.name,
              brand: prod.brand,
              category: prod.category,
              unit: prod.unit,
              price: prod.price,
              stock: prod.stock,
              sku: prod.sku,
              description: prod.description,
              isActive: prod.isActive,
              updatedBy: auth.caller.uid,
              updatedAt: nowTs,
            });
          } else {
            tx.set(prodRefs[i], {
              ...prod,
              createdBy: auth.caller.uid,
              updatedBy: auth.caller.uid,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
          }
        }
        for (let i = 0; i < validPromos.length; i += 1) {
          const promo = validPromos[i];
          if (promoSnaps[i].exists) {
            tx.update(promoRefs[i], {
              type: promo.type,
              value: promo.value,
              label: promo.label,
              minTotal: promo.minTotal,
              isActive: true,
              updatedAt: nowTs,
            });
          } else {
            tx.set(promoRefs[i], {
              ...promo,
              isActive: true,
              createdBy: auth.caller.uid,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
          }
        }
        const st = rawBody?.storeSettings || {};
        tx.set(db.doc('storeSettings/general'), {
          storeName: typeof st.storeName === 'string' && st.storeName.trim() ? st.storeName.trim().slice(0, 100) : 'فروشگاه هوشمند اسکن‌پی',
          terminalId: typeof st.terminalId === 'string' && ID_REGEX.test(st.terminalId.trim()) ? st.terminalId.trim().slice(0, 32) : 'POS-4821',
          defaultVatEnabled: st.defaultVatEnabled !== false,
          vatPercent: Math.max(0, Math.min(30, Number(st.vatPercent) || 10)),
          receiptFooter: typeof st.receiptFooter === 'string' ? st.receiptFooter.trim().slice(0, 200) : 'از خرید شما سپاسگزاریم.',
          updatedBy: auth.caller.uid,
          updatedAt: nowTs,
        });
        writeAuditLogInTx(
          tx,
          db,
          auth.caller,
          'seed_catalog',
          'catalog',
          'initial',
          `بارگذاری اولیه ${cleanProducts.length} کالا و ${rawPromos.length} کد تخفیف`,
          nowTs
        );
      });
      res.json({ ok: true, count: cleanProducts.length });
    } catch (err) {
      handleActionError(err, res, 'بارگذاری اولیه کاتالوگ ناموفق بود.');
    }
  });

  // -------------------------------------------------------------------------
  // 3. Roles (Admins & Staff) with server-side Audit Logs
  // -------------------------------------------------------------------------
  router.post('/api/admin/roles', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const raw = req.body as Record<string, unknown>;
    const collectionName = raw?.collectionName === 'admins' ? 'admins' : raw?.collectionName === 'staff' ? 'staff' : null;
    if (!collectionName) {
      res.status(400).json({ ok: false, error: 'نوع نقش نامعتبر است.' });
      return;
    }
    if (collectionName === 'admins' && auth.role !== 'bootstrapped_admin') {
      res.status(403).json({ ok: false, error: 'فقط مدیر ارشد سیستم مجاز به تعریف مدیر جدید است.' });
      return;
    }

    const uid = typeof raw.uid === 'string' ? raw.uid.trim() : '';
    const email = typeof raw.email === 'string' ? raw.email.trim().slice(0, 120) : '';
    const displayName = typeof raw.displayName === 'string' && raw.displayName.trim()
      ? raw.displayName.trim().slice(0, 80)
      : email.split('@')[0] || uid;

    if (!ID_REGEX.test(uid)) {
      res.status(400).json({ ok: false, error: 'شناسه UID کاربر معتبر نیست.' });
      return;
    }
    if (email.length < 3 || !email.includes('@')) {
      res.status(400).json({ ok: false, error: 'ایمیل کاربر معتبر نیست.' });
      return;
    }

    const targetRole: 'admin' | 'staff' = collectionName === 'admins' ? 'admin' : 'staff';

    try {
      await db.runTransaction(async (tx) => {
        const roleRef = db.doc(`${collectionName}/${uid}`);
        const existingRole = await tx.get(roleRef);
        if (existingRole.exists) {
          throw new CheckoutError(409, 'این کاربر از قبل دارای این نقش است.');
        }
        const nowTs = db.now();
        tx.set(roleRef, {
          uid,
          email,
          displayName,
          role: targetRole,
          addedBy: auth.caller.uid,
          createdAt: nowTs,
        });
        writeAuditLogInTx(
          tx,
          db,
          auth.caller,
          'role_grant',
          'role',
          uid,
          `اعطای نقش ${targetRole} به ${email}`,
          nowTs
        );
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      handleActionError(err, res, 'ثبت دسترسی ناموفق بود.');
    }
  });

  router.delete('/api/admin/roles/:collectionName/:uid', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const collectionName = req.params.collectionName === 'admins' ? 'admins' : req.params.collectionName === 'staff' ? 'staff' : null;
    const uid = String(req.params.uid || '').trim();
    if (!collectionName || !ID_REGEX.test(uid)) {
      res.status(400).json({ ok: false, error: 'پارامترهای حذف نقش معتبر نیست.' });
      return;
    }
    if (collectionName === 'admins' && auth.role !== 'bootstrapped_admin') {
      res.status(403).json({ ok: false, error: 'فقط مدیر ارشد سیستم مجاز به لغو دسترسی مدیر است.' });
      return;
    }

    try {
      await db.runTransaction(async (tx) => {
        const ref = db.doc(`${collectionName}/${uid}`);
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new CheckoutError(404, 'نقش مورد نظر پیدا نشد.');
        }
        const email = typeof snap.data()?.email === 'string' ? snap.data()?.email : uid;
        const nowTs = db.now();
        tx.delete(ref);
        writeAuditLogInTx(
          tx,
          db,
          auth.caller,
          'role_revoke',
          'role',
          uid,
          `لغو نقش ${collectionName === 'admins' ? 'admin' : 'staff'} از ${email}`,
          nowTs
        );
      });
      res.json({ ok: true });
    } catch (err) {
      handleActionError(err, res, 'لغو دسترسی ناموفق بود.');
    }
  });

  // -------------------------------------------------------------------------
  // 4. Promo Codes & Store Settings (with server-side Audit Logs)
  // -------------------------------------------------------------------------
  router.post('/api/admin/promos', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const raw = req.body as Record<string, unknown>;
    const code = typeof raw?.code === 'string' ? raw.code.trim().toUpperCase() : '';
    const isEdit = Boolean(raw?.isEdit);
    const type = raw?.type === 'fixed' ? 'fixed' : raw?.type === 'percent' ? 'percent' : null;
    const value = Math.round(Number(raw?.value));
    const label = typeof raw?.label === 'string' ? raw.label.trim().slice(0, 80) : '';
    const minTotal = Math.max(0, Math.round(Number(raw?.minTotal) || 0));
    const isActive = raw?.isActive === undefined ? true : Boolean(raw.isActive);

    if (!PROMO_REGEX.test(code)) {
      res.status(400).json({ ok: false, error: 'کد تخفیف باید ۲ تا ۳۲ کاراکتر بزرگ انگلیسی، عدد، - یا _ باشد.' });
      return;
    }
    if (!type) {
      res.status(400).json({ ok: false, error: 'نوع کد تخفیف معتبر نیست.' });
      return;
    }
    if (type === 'percent' && (!Number.isFinite(value) || value <= 0 || value > 100)) {
      res.status(400).json({ ok: false, error: 'درصد تخفیف باید بین ۱ تا ۱۰۰ باشد.' });
      return;
    }
    if (type === 'fixed' && (!Number.isFinite(value) || value <= 0 || value > 100_000_000)) {
      res.status(400).json({ ok: false, error: 'مبلغ تخفیف ثابت معتبر نیست.' });
      return;
    }
    if (!label) {
      res.status(400).json({ ok: false, error: 'عنوان نمایشی کد تخفیف الزامی است.' });
      return;
    }

    try {
      await db.runTransaction(async (tx) => {
        const ref = db.doc(`promoCodes/${code}`);
        const snap = await tx.get(ref);
        const nowTs = db.now();
        if (isEdit) {
          if (!snap.exists) throw new CheckoutError(404, 'کد تخفیف برای ویرایش پیدا نشد.');
          tx.update(ref, { type, value, label, minTotal, isActive, updatedAt: nowTs });
          writeAuditLogInTx(tx, db, auth.caller, 'promo_update', 'promo', code, `ویرایش کد تخفیف ${code}`, nowTs);
        } else {
          if (snap.exists) throw new CheckoutError(409, `کد تخفیف ${code} از قبل وجود دارد.`);
          tx.set(ref, {
            code,
            type,
            value,
            label,
            minTotal,
            isActive,
            createdBy: auth.caller.uid,
            createdAt: nowTs,
            updatedAt: nowTs,
          });
          writeAuditLogInTx(tx, db, auth.caller, 'promo_create', 'promo', code, `ایجاد کد تخفیف ${code}`, nowTs);
        }
      });
      res.status(isEdit ? 200 : 201).json({ ok: true });
    } catch (err) {
      handleActionError(err, res, 'ذخیره کد تخفیف با خطا مواجه شد.');
    }
  });

  router.delete('/api/admin/promos/:code', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const code = String(req.params.code || '').trim().toUpperCase();
    if (!PROMO_REGEX.test(code)) {
      res.status(400).json({ ok: false, error: 'کد تخفیف نامعتبر است.' });
      return;
    }

    try {
      await db.runTransaction(async (tx) => {
        const ref = db.doc(`promoCodes/${code}`);
        const snap = await tx.get(ref);
        if (!snap.exists) throw new CheckoutError(404, 'کد تخفیف پیدا نشد.');
        const nowTs = db.now();
        tx.delete(ref);
        writeAuditLogInTx(tx, db, auth.caller, 'promo_delete', 'promo', code, `حذف کد تخفیف ${code}`, nowTs);
      });
      res.json({ ok: true });
    } catch (err) {
      handleActionError(err, res, 'حذف کد تخفیف ناموفق بود.');
    }
  });

  router.put('/api/admin/settings', async (req: Request, res: Response) => {
    const auth = await requireAdmin(req, res);
    if (!auth) return;
    const { db } = auth;

    const raw = req.body as Record<string, unknown>;
    const storeName = typeof raw?.storeName === 'string' ? raw.storeName.trim().slice(0, 100) : '';
    const terminalId = typeof raw?.terminalId === 'string' ? raw.terminalId.trim().slice(0, 32) : '';
    const defaultVatEnabled = Boolean(raw?.defaultVatEnabled);
    const vatPercent = Math.max(0, Math.min(30, Number(raw?.vatPercent) || 0));
    const receiptFooter = typeof raw?.receiptFooter === 'string' ? raw.receiptFooter.trim().slice(0, 200) : '';

    if (!storeName) {
      res.status(400).json({ ok: false, error: 'نام فروشگاه الزامی است.' });
      return;
    }
    if (!ID_REGEX.test(terminalId) || terminalId.length < 2) {
      res.status(400).json({ ok: false, error: 'شناسه پایانه فقط باید شامل حروف انگلیسی، عدد، - یا _ باشد.' });
      return;
    }

    try {
      await db.runTransaction(async (tx) => {
        const nowTs = db.now();
        tx.set(db.doc('storeSettings/general'), {
          storeName,
          terminalId,
          defaultVatEnabled,
          vatPercent,
          receiptFooter,
          updatedBy: auth.caller.uid,
          updatedAt: nowTs,
        });
        writeAuditLogInTx(
          tx,
          db,
          auth.caller,
          'settings_update',
          'settings',
          'general',
          `به‌روزرسانی تنظیمات فروشگاه: ${storeName}`,
          nowTs
        );
      });
      res.json({ ok: true });
    } catch (err) {
      handleActionError(err, res, 'ذخیره تنظیمات فروشگاه با خطا مواجه شد.');
    }
  });

  return router;
}
