import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_PRODUCTS, PROMO_CODES, STORE_NAME, TERMINAL_ID } from '../data/products';
import type {
  AuditLog,
  CartItem,
  DiscountCode,
  Product,
  ProductCategory,
  Receipt,
  RoleEntry,
  StoreSettings,
} from '../types/store';

// Blueprint-synced regex and boundary constants
export const BARCODE_REGEX = /^[a-zA-Z0-9_-]+$/;
export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const PROMO_REGEX = /^[A-Z0-9_-]+$/;
export const SKU_REGEX = /^[a-zA-Z0-9_-]*$/;
export const VALID_CATEGORIES: ProductCategory[] = [
  'لبنیات',
  'نوشیدنی',
  'خواربار',
  'تنقلات',
  'بهداشتی',
  'نان و صبحانه',
  'سایر',
];

function timestampToIso(ts: unknown): string {
  if (ts instanceof Timestamp) return ts.toDate().toISOString();
  if (typeof ts === 'string') return ts;
  return new Date().toISOString();
}

export function validateProductInput(input: {
  barcode: string;
  name: string;
  brand: string;
  category: ProductCategory;
  unit: string;
  price: number;
  stock: number;
  sku?: string;
  description?: string;
}): string | null {
  const bc = input.barcode.trim();
  if (!bc || bc.length > 64 || !BARCODE_REGEX.test(bc)) {
    return 'بارکد باید بین ۱ تا ۶۴ کاراکتر انگلیسی، عدد، خط تیره یا زیرخط باشد.';
  }
  if (!input.name.trim() || input.name.trim().length > 120) {
    return 'نام کالا باید بین ۱ تا ۱۲۰ کاراکتر باشد.';
  }
  if (!input.brand.trim() || input.brand.trim().length > 80) {
    return 'نام برند باید بین ۱ تا ۸۰ کاراکتر باشد.';
  }
  if (!VALID_CATEGORIES.includes(input.category)) {
    return 'دسته‌بندی انتخاب‌شده معتبر نیست.';
  }
  if (!input.unit.trim() || input.unit.trim().length > 40) {
    return 'واحد کالا باید بین ۱ تا ۴۰ کاراکتر باشد.';
  }
  if (!Number.isFinite(input.price) || input.price <= 0 || input.price > 1_000_000_000) {
    return 'قیمت باید عددی بین ۱ تا ۱٬۰۰۰٬۰۰۰٬۰۰۰ تومان باشد.';
  }
  if (!Number.isFinite(input.stock) || input.stock < 0 || input.stock > 1_000_000) {
    return 'موجودی انبار باید عددی بین ۰ تا ۱٬۰۰۰٬۰۰۰ باشد.';
  }
  if (input.sku && (input.sku.length > 40 || !SKU_REGEX.test(input.sku))) {
    return 'کد SKU فقط می‌تواند شامل حروف انگلیسی، عدد، - و _ (حداکثر ۴۰ کاراکتر) باشد.';
  }
  if (input.description && input.description.length > 400) {
    return 'توضیحات کالا نباید بیشتر از ۴۰۰ کاراکتر باشد.';
  }
  return null;
}

async function appendAuditLog(
  action: AuditLog['action'],
  targetType: AuditLog['targetType'],
  targetId: string,
  summary: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const logId = `log_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      actorId: user.uid,
      actorEmail: (user.email ?? 'unknown@local').slice(0, 120),
      action,
      targetType,
      targetId: targetId.slice(0, 128),
      summary: summary.slice(0, 240),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ---------------------------------------------------------------------------
// Products CRUD
// ---------------------------------------------------------------------------
export async function fetchActiveProducts(): Promise<Product[]> {
  const path = 'products';
  try {
    const q = query(
      collection(db, path),
      where('isActive', '==', true),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Product);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllProductsForStaff(): Promise<Product[]> {
  const path = 'products';
  try {
    const q = query(collection(db, path), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Product);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveProductToCloud(
  product: {
    barcode: string;
    name: string;
    brand: string;
    category: ProductCategory;
    unit: string;
    price: number;
    stock: number;
    sku?: string;
    description?: string;
    isActive: boolean;
  },
  isEdit: boolean
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('برای ثبت یا ویرایش کالا باید با حساب تأییدشده وارد شوید.');
  }
  const validationError = validateProductInput(product);
  if (validationError) throw new Error(validationError);

  const bc = product.barcode.trim();
  const path = `products/${bc}`;
  try {
    const ref = doc(db, 'products', bc);
    const cleanSku = product.sku?.trim() ?? '';
    const cleanDesc = product.description?.trim() ?? '';

    if (isEdit) {
      await updateDoc(ref, {
        name: product.name.trim().slice(0, 120),
        brand: product.brand.trim().slice(0, 80),
        category: product.category,
        unit: product.unit.trim().slice(0, 40),
        price: Math.round(product.price),
        stock: Math.round(product.stock),
        sku: cleanSku.slice(0, 40),
        description: cleanDesc.slice(0, 400),
        isActive: Boolean(product.isActive),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog('product_update', 'product', bc, `ویرایش کالا: ${product.name.trim()} (${product.price} تومان)`);
    } else {
      await setDoc(ref, {
        barcode: bc,
        name: product.name.trim().slice(0, 120),
        brand: product.brand.trim().slice(0, 80),
        category: product.category,
        unit: product.unit.trim().slice(0, 40),
        price: Math.round(product.price),
        stock: Math.round(product.stock),
        sku: cleanSku.slice(0, 40),
        description: cleanDesc.slice(0, 400),
        isActive: Boolean(product.isActive),
        createdBy: user.uid,
        updatedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog('product_create', 'product', bc, `تعریف کالای جدید: ${product.name.trim()} (${product.price} تومان)`);
    }
  } catch (error) {
    handleFirestoreError(error, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteProductFromCloud(barcode: string, productName: string): Promise<void> {
  const path = `products/${barcode}`;
  try {
    await deleteDoc(doc(db, 'products', barcode));
    await appendAuditLog('product_delete', 'product', barcode, `حذف کالا: ${productName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function seedInitialCatalogToCloud(): Promise<number> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('ابتدا با حساب مدیر وارد شوید.');
  }
  const batch = writeBatch(db);
  // Keep initial batch compact (all 18 default products + 3 promos + store settings)
  DEFAULT_PRODUCTS.forEach((p) => {
    batch.set(
      doc(db, 'products', p.barcode),
      {
        barcode: p.barcode,
        name: p.name,
        brand: p.brand,
        category: p.category,
        unit: p.unit,
        price: p.price,
        stock: 50,
        sku: `SKU-${p.barcode.slice(-5)}`,
        description: '',
        isActive: true,
        createdBy: user.uid,
        updatedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );
  });

  PROMO_CODES.forEach((promo) => {
    batch.set(
      doc(db, 'promoCodes', promo.code),
      {
        code: promo.code,
        type: promo.type,
        value: promo.value,
        label: promo.label,
        minTotal: promo.minTotal,
        isActive: true,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );
  });

  batch.set(
    doc(db, 'storeSettings', 'general'),
    {
      storeName: STORE_NAME,
      terminalId: TERMINAL_ID,
      defaultVatEnabled: true,
      vatPercent: 10,
      receiptFooter: 'از خرید شما سپاسگزاریم.',
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    },
    { merge: false }
  );

  try {
    await batch.commit();
    await appendAuditLog('seed_catalog', 'catalog', 'initial', `بارگذاری اولیه ${DEFAULT_PRODUCTS.length} کالا و ${PROMO_CODES.length} کد تخفیف`);
    return DEFAULT_PRODUCTS.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}

// ---------------------------------------------------------------------------
// Promo Codes
// ---------------------------------------------------------------------------
export async function lookupPromoCode(codeRaw: string): Promise<DiscountCode | null> {
  const code = codeRaw.trim().toUpperCase();
  if (!code || code.length < 2 || code.length > 32 || !PROMO_REGEX.test(code)) {
    return null;
  }
  const path = `promoCodes/${code}`;
  try {
    const snap = await getDoc(doc(db, 'promoCodes', code));
    if (!snap.exists()) return null;
    const data = snap.data() as DiscountCode;
    return data.isActive ? data : null;
  } catch {
    return null;
  }
}

export async function fetchAllPromoCodes(): Promise<DiscountCode[]> {
  const path = 'promoCodes';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as DiscountCode);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function savePromoCodeToCloud(
  promo: {
    code: string;
    type: 'percent' | 'fixed';
    value: number;
    label: string;
    minTotal: number;
    isActive: boolean;
  },
  isEdit: boolean
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) throw new Error('نیاز به ورود مدیر است.');
  const code = promo.code.trim().toUpperCase();
  if (code.length < 2 || code.length > 32 || !PROMO_REGEX.test(code)) {
    throw new Error('کد تخفیف باید ۲ تا ۳۲ کاراکتر بزرگ انگلیسی، عدد، - یا _ باشد.');
  }
  if (promo.type === 'percent' && (promo.value <= 0 || promo.value > 100)) {
    throw new Error('درصد تخفیف باید بین ۱ تا ۱۰۰ باشد.');
  }
  if (promo.type === 'fixed' && (promo.value <= 0 || promo.value > 100_000_000)) {
    throw new Error('مبلغ تخفیف ثابت معتبر نیست.');
  }

  const path = `promoCodes/${code}`;
  try {
    if (isEdit) {
      await updateDoc(doc(db, 'promoCodes', code), {
        type: promo.type,
        value: Math.round(promo.value),
        label: promo.label.trim().slice(0, 80),
        minTotal: Math.max(0, Math.round(promo.minTotal)),
        isActive: Boolean(promo.isActive),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog('promo_update', 'promo', code, `ویرایش کد تخفیف ${code}`);
    } else {
      await setDoc(doc(db, 'promoCodes', code), {
        code,
        type: promo.type,
        value: Math.round(promo.value),
        label: promo.label.trim().slice(0, 80),
        minTotal: Math.max(0, Math.round(promo.minTotal)),
        isActive: Boolean(promo.isActive),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog('promo_create', 'promo', code, `ایجاد کد تخفیف ${code}`);
    }
  } catch (error) {
    handleFirestoreError(error, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deletePromoCodeFromCloud(code: string): Promise<void> {
  const path = `promoCodes/${code}`;
  try {
    await deleteDoc(doc(db, 'promoCodes', code));
    await appendAuditLog('promo_delete', 'promo', code, `حذف کد تخفیف ${code}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Receipts (Atomic Write Batch with Immutable Line Item Subcollection)
// ---------------------------------------------------------------------------
export async function saveReceiptToCloud(receipt: Receipt): Promise<void> {
  const user = auth.currentUser;
  if (!user || (!user.emailVerified && !user.phoneNumber)) return;
  const path = `receipts/${receipt.id}`;
  const batch = writeBatch(db);
  const itemCount = receipt.items.reduce((sum, i) => sum + i.quantity, 0);

  const payload: Record<string, unknown> = {
    id: receipt.id,
    ownerId: user.uid,
    trackingCode: receipt.trackingCode,
    terminalId: receipt.terminalId.slice(0, 32),
    storeName: receipt.storeName.slice(0, 100),
    itemCount,
    subtotal: Math.round(receipt.subtotal),
    discountAmount: Math.round(receipt.discountAmount),
    vatEnabled: Boolean(receipt.vatEnabled),
    vatAmount: Math.round(receipt.vatAmount),
    total: Math.round(receipt.subtotal) - Math.round(receipt.discountAmount) + Math.round(receipt.vatAmount),
    paymentMethod: receipt.paymentMethod,
    paymentLabel: receipt.paymentLabel.slice(0, 64),
    status: 'paid',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (user.email) payload.ownerEmail = user.email.slice(0, 120);
  if (user.phoneNumber) payload.ownerPhone = user.phoneNumber.slice(0, 24);
  if (receipt.discountCode) payload.discountCode = receipt.discountCode.slice(0, 32);
  if (receipt.cardMasked) payload.cardMasked = receipt.cardMasked.slice(0, 32);
  if (receipt.bankName) payload.bankName = receipt.bankName.slice(0, 64);
  if (receipt.customerNote) payload.customerNote = receipt.customerNote.slice(0, 200);

  batch.set(doc(db, 'receipts', receipt.id), payload);

  receipt.items.forEach((item) => {
    const cleanBc = item.product.barcode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!cleanBc) return;
    const price = Math.round(item.product.price);
    const qty = Math.round(item.quantity);
    batch.set(doc(db, 'receipts', receipt.id, 'items', cleanBc), {
      barcode: cleanBc,
      name: item.product.name.slice(0, 120),
      brand: item.product.brand.slice(0, 80),
      unit: item.product.unit.slice(0, 40),
      price,
      quantity: qty,
      lineTotal: price * qty,
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchReceiptItems(receiptId: string): Promise<CartItem[]> {
  const path = `receipts/${receiptId}/items`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        quantity: Number(data.quantity) || 1,
        product: {
          barcode: String(data.barcode),
          name: String(data.name),
          brand: String(data.brand),
          unit: String(data.unit),
          price: Number(data.price) || 0,
          category: 'سایر',
        },
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function mapReceiptDoc(data: Record<string, unknown>): Receipt {
  return {
    id: String(data.id),
    ownerId: data.ownerId ? String(data.ownerId) : undefined,
    ownerEmail: data.ownerEmail ? String(data.ownerEmail) : undefined,
    ownerPhone: data.ownerPhone ? String(data.ownerPhone) : undefined,
    trackingCode: String(data.trackingCode),
    terminalId: String(data.terminalId),
    storeName: String(data.storeName),
    createdAt: timestampToIso(data.createdAt),
    items: [],
    subtotal: Number(data.subtotal) || 0,
    discountCode: data.discountCode ? String(data.discountCode) : undefined,
    discountAmount: Number(data.discountAmount) || 0,
    vatEnabled: Boolean(data.vatEnabled),
    vatAmount: Number(data.vatAmount) || 0,
    total: Number(data.total) || 0,
    paymentMethod: (data.paymentMethod as Receipt['paymentMethod']) || 'card',
    paymentLabel: String(data.paymentLabel),
    cardMasked: data.cardMasked ? String(data.cardMasked) : undefined,
    bankName: data.bankName ? String(data.bankName) : undefined,
    customerNote: data.customerNote ? String(data.customerNote) : undefined,
    status: (data.status as Receipt['status']) || 'paid',
    isCloudSynced: true,
  };
}

export async function fetchReceiptsForUser(uid: string): Promise<Receipt[]> {
  const path = 'receipts';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapReceiptDoc(d.data()))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllReceiptsForAdmin(): Promise<Receipt[]> {
  const path = 'receipts';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapReceiptDoc(d.data()))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function refundReceiptInCloud(receiptId: string): Promise<void> {
  const path = `receipts/${receiptId}`;
  try {
    await updateDoc(doc(db, 'receipts', receiptId), {
      status: 'refunded',
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog('receipt_refund', 'receipt', receiptId, `ثبت مرجوعی برای رسید ${receiptId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Roles (Admins & Staff)
// ---------------------------------------------------------------------------
export async function fetchRolesCollection(collectionName: 'admins' | 'staff'): Promise<RoleEntry[]> {
  try {
    const snap = await getDocs(query(collection(db, collectionName), limit(100)));
    return snap.docs.map((d) => d.data() as RoleEntry);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  }
}

export async function grantRoleInCloud(
  collectionName: 'admins' | 'staff',
  entry: { uid: string; email: string; displayName: string }
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) throw new Error('نیاز به ورود مدیر است.');
  const uid = entry.uid.trim();
  if (!ID_REGEX.test(uid)) throw new Error('شناسه UID کاربر معتبر نیست.');
  const role: 'admin' | 'staff' = collectionName === 'admins' ? 'admin' : 'staff';
  const path = `${collectionName}/${uid}`;
  try {
    await setDoc(doc(db, collectionName, uid), {
      uid,
      email: entry.email.trim().slice(0, 120),
      displayName: entry.displayName.trim().slice(0, 80),
      role,
      addedBy: user.uid,
      createdAt: serverTimestamp(),
    });
    await appendAuditLog('role_grant', 'role', uid, `اعطای نقش ${role} به ${entry.email.trim()}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeRoleInCloud(
  collectionName: 'admins' | 'staff',
  uid: string,
  email: string
): Promise<void> {
  const path = `${collectionName}/${uid}`;
  try {
    await deleteDoc(doc(db, collectionName, uid));
    await appendAuditLog('role_revoke', 'role', uid, `لغو نقش ${collectionName === 'admins' ? 'admin' : 'staff'} از ${email}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Audit Logs & Store Settings
// ---------------------------------------------------------------------------
export async function fetchAuditLogs(): Promise<AuditLog[]> {
  const path = 'auditLogs';
  try {
    const snap = await getDocs(query(collection(db, path), limit(80)));
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          actorId: String(data.actorId),
          actorEmail: String(data.actorEmail),
          action: data.action as AuditLog['action'],
          targetType: data.targetType as AuditLog['targetType'],
          targetId: String(data.targetId),
          summary: String(data.summary),
          createdAtIso: timestampToIso(data.createdAt),
        };
      })
      .sort((a, b) => ((a.createdAtIso ?? '') < (b.createdAtIso ?? '') ? 1 : -1));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchStoreSettings(): Promise<StoreSettings | null> {
  const path = 'storeSettings/general';
  try {
    const snap = await getDoc(doc(db, 'storeSettings', 'general'));
    if (!snap.exists()) return null;
    return snap.data() as StoreSettings;
  } catch {
    return null;
  }
}

export async function saveStoreSettingsToCloud(settings: {
  storeName: string;
  terminalId: string;
  defaultVatEnabled: boolean;
  vatPercent: number;
  receiptFooter?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) throw new Error('نیاز به ورود مدیر است.');
  const path = 'storeSettings/general';
  if (!ID_REGEX.test(settings.terminalId.trim())) {
    throw new Error('شناسه پایانه فقط باید شامل حروف انگلیسی، عدد، - یا _ باشد.');
  }
  try {
    await setDoc(doc(db, 'storeSettings', 'general'), {
      storeName: settings.storeName.trim().slice(0, 100),
      terminalId: settings.terminalId.trim().slice(0, 32),
      defaultVatEnabled: Boolean(settings.defaultVatEnabled),
      vatPercent: Math.max(0, Math.min(30, Number(settings.vatPercent) || 0)),
      receiptFooter: (settings.receiptFooter ?? '').trim().slice(0, 200),
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog('settings_update', 'settings', 'general', `به‌روزرسانی تنظیمات فروشگاه: ${settings.storeName.trim()}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
