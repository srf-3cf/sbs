import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import {
  activateFirestoreRestBridge,
  auth,
  db,
  ensureFirestoreTransportReady,
  handleFirestoreError,
  isTransientFirestoreTransportError,
  OperationType,
  shouldUseFirestoreRestBridge,
} from '../lib/firebase';
import { restGetDoc, restRunQuery } from './firestoreRest';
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

async function runWithFirestoreFallback<T>(
  operationType: OperationType,
  path: string,
  sdkOp: () => Promise<T>,
  restOp: () => Promise<T>
): Promise<T> {
  try {
    await ensureFirestoreTransportReady();
    if (shouldUseFirestoreRestBridge()) {
      return await restOp();
    }
    return await sdkOp();
  } catch (error) {
    if (isTransientFirestoreTransportError(error)) {
      activateFirestoreRestBridge();
      try {
        return await restOp();
      } catch (restError) {
        handleFirestoreError(restError, operationType, path);
      }
    }
    handleFirestoreError(error, operationType, path);
  }
}

async function callAdminApi<T extends { ok: boolean; error?: string }>(
  path: string,
  options: { method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown }
): Promise<T> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('برای انجام این عملیات باید با حساب گوگل تأییدشده وارد شوید.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(path, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const payload = (await res.json().catch(() => ({ ok: false }))) as T;
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || 'اجرای عملیات در سرور ناموفق بود.');
  }
  return payload;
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

// ---------------------------------------------------------------------------
// Products Reads + Server-side Mutations (audit-logged server-side)
// ---------------------------------------------------------------------------
export async function fetchActiveProducts(): Promise<Product[]> {
  const path = 'products';
  return runWithFirestoreFallback(
    OperationType.LIST,
    path,
    async () => {
      const q = query(
        collection(db, path),
        where('isActive', '==', true),
        limit(300)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as Product);
    },
    async () => {
      const docs = await restRunQuery({
        collectionId: 'products',
        whereField: 'isActive',
        whereOp: 'EQUAL',
        whereValue: true,
        limitCount: 300,
      });
      return docs.map((d) => d.data as unknown as Product);
    }
  );
}

export async function fetchAllProductsForStaff(): Promise<Product[]> {
  const path = 'products';
  return runWithFirestoreFallback(
    OperationType.LIST,
    path,
    async () => {
      const q = query(collection(db, path), limit(300));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as Product);
    },
    async () => {
      const docs = await restRunQuery({
        collectionId: 'products',
        limitCount: 300,
      });
      return docs.map((d) => d.data as unknown as Product);
    }
  );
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
  isEdit: boolean,
  stockOnly = false
): Promise<void> {
  const bc = product.barcode.trim();
  if (isEdit && stockOnly) {
    const stock = Math.round(Number(product.stock));
    if (!Number.isFinite(stock) || stock < 0 || stock > 1_000_000) {
      throw new Error('موجودی انبار باید عددی بین ۰ تا ۱٬۰۰۰٬۰۰۰ باشد.');
    }
    await callAdminApi(`/api/admin/products/${encodeURIComponent(bc)}`, {
      method: 'PATCH',
      body: { stock },
    });
    return;
  }

  const validationError = validateProductInput(product);
  if (validationError) throw new Error(validationError);

  const cleanPayload = {
    barcode: bc,
    name: product.name.trim().slice(0, 120),
    brand: product.brand.trim().slice(0, 80),
    category: product.category,
    unit: product.unit.trim().slice(0, 40),
    price: Math.round(product.price),
    stock: Math.round(product.stock),
    sku: (product.sku?.trim() ?? '').slice(0, 40),
    description: (product.description?.trim() ?? '').slice(0, 400),
    isActive: Boolean(product.isActive),
  };

  if (isEdit) {
    await callAdminApi(`/api/admin/products/${encodeURIComponent(bc)}`, {
      method: 'PATCH',
      body: cleanPayload,
    });
  } else {
    await callAdminApi('/api/admin/products', {
      method: 'POST',
      body: cleanPayload,
    });
  }
}

export async function bulkImportProductsToCloud(
  items: Array<{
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
  }>
): Promise<{ createdCount: number; updatedCount: number; totalProcessed: number }> {
  const res = await callAdminApi<{
    ok: boolean;
    createdCount: number;
    updatedCount: number;
    totalProcessed: number;
    error?: string;
  }>('/api/admin/products/bulk', {
    method: 'POST',
    body: { items },
  });
  return {
    createdCount: res.createdCount,
    updatedCount: res.updatedCount,
    totalProcessed: res.totalProcessed,
  };
}

export async function deleteProductFromCloud(barcode: string, _productName?: string): Promise<void> {
  await callAdminApi(`/api/admin/products/${encodeURIComponent(barcode.trim())}`, {
    method: 'DELETE',
  });
}

export async function seedInitialCatalogToCloud(): Promise<number> {
  const res = await callAdminApi<{ ok: boolean; count: number; error?: string }>(
    '/api/admin/seed-catalog',
    {
      method: 'POST',
      body: {
        products: DEFAULT_PRODUCTS.map((p) => ({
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
        })),
        promos: PROMO_CODES,
        storeSettings: {
          storeName: STORE_NAME,
          terminalId: TERMINAL_ID,
          defaultVatEnabled: true,
          vatPercent: 10,
          receiptFooter: 'از خرید شما سپاسگزاریم.',
        },
      },
    }
  );
  return res.count;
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
    await ensureFirestoreTransportReady();
    if (shouldUseFirestoreRestBridge()) {
      const snap = await restGetDoc(path);
      if (!snap.exists || !snap.data) return null;
      const data = snap.data as unknown as DiscountCode;
      return data.isActive ? data : null;
    }
    const snap = await getDoc(doc(db, 'promoCodes', code));
    if (!snap.exists()) return null;
    const data = snap.data() as DiscountCode;
    return data.isActive ? data : null;
  } catch (error) {
    if (isTransientFirestoreTransportError(error)) {
      activateFirestoreRestBridge();
      try {
        const snap = await restGetDoc(path);
        if (!snap.exists || !snap.data) return null;
        const data = snap.data as unknown as DiscountCode;
        return data.isActive ? data : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function fetchAllPromoCodes(): Promise<DiscountCode[]> {
  const path = 'promoCodes';
  return runWithFirestoreFallback(
    OperationType.LIST,
    path,
    async () => {
      const q = query(collection(db, path), limit(100));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as DiscountCode);
    },
    async () => {
      const docs = await restRunQuery({ collectionId: 'promoCodes', limitCount: 100 });
      return docs.map((d) => d.data as unknown as DiscountCode);
    }
  );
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

  await callAdminApi('/api/admin/promos', {
    method: 'POST',
    body: {
      code,
      type: promo.type,
      value: Math.round(promo.value),
      label: promo.label.trim().slice(0, 80),
      minTotal: Math.max(0, Math.round(promo.minTotal)),
      isActive: Boolean(promo.isActive),
      isEdit,
    },
  });
}

export async function deletePromoCodeFromCloud(code: string): Promise<void> {
  await callAdminApi(`/api/admin/promos/${encodeURIComponent(code.trim().toUpperCase())}`, {
    method: 'DELETE',
  });
}

// ---------------------------------------------------------------------------
// Receipts (Read-only on client; creation & refunds handled transactionally on server)
// ---------------------------------------------------------------------------

export async function fetchReceiptItems(receiptId: string): Promise<CartItem[]> {
  const path = `receipts/${receiptId}/items`;
  const mapRow = (data: Record<string, unknown>): CartItem => ({
    quantity: Number(data.quantity) || 1,
    product: {
      barcode: String(data.barcode),
      name: String(data.name),
      brand: String(data.brand),
      unit: String(data.unit),
      price: Number(data.price) || 0,
      category: 'سایر',
    },
  });

  return runWithFirestoreFallback(
    OperationType.LIST,
    path,
    async () => {
      const snap = await getDocs(query(collection(db, path), limit(100)));
      return snap.docs.map((d) => mapRow(d.data()));
    },
    async () => {
      const docs = await restRunQuery({
        parentPath: `receipts/${receiptId}`,
        collectionId: 'items',
        limitCount: 100,
      });
      return docs.map((d) => mapRow(d.data));
    }
  );
}

function mapReceiptDoc(data: Record<string, unknown>): Receipt {
  return {
    id: String(data.id),
    receiptNumber: data.receiptNumber ? String(data.receiptNumber) : undefined,
    ownerId: data.ownerId ? String(data.ownerId) : undefined,
    ownerEmail: data.ownerEmail ? String(data.ownerEmail) : undefined,
    ownerPhone: data.ownerPhone ? String(data.ownerPhone) : undefined,
    trackingCode: String(data.trackingCode),
    terminalId: String(data.terminalId),
    storeName: String(data.storeName),
    createdAt: timestampToIso(data.createdAt),
    itemCount: typeof data.itemCount === 'number' ? data.itemCount : undefined,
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
  return runWithFirestoreFallback(
    OperationType.LIST,
    path,
    async () => {
      const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => mapReceiptDoc(d.data()))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    },
    async () => {
      const docs = await restRunQuery({
        collectionId: 'receipts',
        whereField: 'ownerId',
        whereOp: 'EQUAL',
        whereValue: uid,
        limitCount: 50,
      });
      return docs
        .map((d) => mapReceiptDoc(d.data))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    }
  );
}

export async function fetchAllReceiptsForAdmin(): Promise<Receipt[]> {
  const path = 'receipts';
  return runWithFirestoreFallback(
    OperationType.LIST,
    path,
    async () => {
      const q = query(collection(db, path), limit(100));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => mapReceiptDoc(d.data()))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    },
    async () => {
      const docs = await restRunQuery({ collectionId: 'receipts', limitCount: 100 });
      return docs
        .map((d) => mapReceiptDoc(d.data))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    }
  );
}

export async function refundReceiptInCloud(
  receiptId: string
): Promise<{ restoredUnits: number; walletRefundedAmount: number }> {
  const res = await callAdminApi<{
    ok: boolean;
    restoredUnits: number;
    walletRefundedAmount: number;
    error?: string;
  }>(`/api/admin/receipts/${encodeURIComponent(receiptId.trim())}/refund`, {
    method: 'POST',
  });
  return {
    restoredUnits: res.restoredUnits ?? 0,
    walletRefundedAmount: res.walletRefundedAmount ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Roles (Admins & Staff) - server-side mutations with Audit Logs
// ---------------------------------------------------------------------------
export async function fetchRolesCollection(collectionName: 'admins' | 'staff'): Promise<RoleEntry[]> {
  return runWithFirestoreFallback(
    OperationType.LIST,
    collectionName,
    async () => {
      const snap = await getDocs(query(collection(db, collectionName), limit(100)));
      return snap.docs.map((d) => d.data() as RoleEntry);
    },
    async () => {
      const docs = await restRunQuery({ collectionId: collectionName, limitCount: 100 });
      return docs.map((d) => d.data as unknown as RoleEntry);
    }
  );
}

export async function grantRoleInCloud(
  collectionName: 'admins' | 'staff',
  entry: { uid: string; email: string; displayName: string }
): Promise<void> {
  const uid = entry.uid.trim();
  if (!ID_REGEX.test(uid)) throw new Error('شناسه UID کاربر معتبر نیست.');
  await callAdminApi('/api/admin/roles', {
    method: 'POST',
    body: {
      collectionName,
      uid,
      email: entry.email.trim().slice(0, 120),
      displayName: entry.displayName.trim().slice(0, 80),
    },
  });
}

export async function revokeRoleInCloud(
  collectionName: 'admins' | 'staff',
  uid: string,
  _email?: string
): Promise<void> {
  await callAdminApi(
    `/api/admin/roles/${encodeURIComponent(collectionName)}/${encodeURIComponent(uid.trim())}`,
    {
      method: 'DELETE',
    }
  );
}

// ---------------------------------------------------------------------------
// Audit Logs (read-only on client) & Store Settings
// ---------------------------------------------------------------------------
export async function fetchAuditLogs(): Promise<AuditLog[]> {
  const path = 'auditLogs';
  const mapLog = (id: string, data: Record<string, unknown>): AuditLog => ({
    id,
    actorId: String(data.actorId),
    actorEmail: String(data.actorEmail),
    action: data.action as AuditLog['action'],
    targetType: data.targetType as AuditLog['targetType'],
    targetId: String(data.targetId),
    summary: String(data.summary),
    createdAtIso: timestampToIso(data.createdAt),
  });

  return runWithFirestoreFallback(
    OperationType.LIST,
    path,
    async () => {
      const snap = await getDocs(query(collection(db, path), limit(80)));
      return snap.docs
        .map((d) => mapLog(d.id, d.data()))
        .sort((a, b) => ((a.createdAtIso ?? '') < (b.createdAtIso ?? '') ? 1 : -1));
    },
    async () => {
      const docs = await restRunQuery({ collectionId: 'auditLogs', limitCount: 80 });
      return docs
        .map((d) => mapLog(d.id, d.data))
        .sort((a, b) => ((a.createdAtIso ?? '') < (b.createdAtIso ?? '') ? 1 : -1));
    }
  );
}

export async function fetchStoreSettings(): Promise<StoreSettings | null> {
  const path = 'storeSettings/general';
  try {
    await ensureFirestoreTransportReady();
    if (shouldUseFirestoreRestBridge()) {
      const snap = await restGetDoc(path);
      return snap.exists && snap.data ? (snap.data as unknown as StoreSettings) : null;
    }
    const snap = await getDoc(doc(db, 'storeSettings', 'general'));
    if (!snap.exists()) return null;
    return snap.data() as StoreSettings;
  } catch (error) {
    if (isTransientFirestoreTransportError(error)) {
      activateFirestoreRestBridge();
      try {
        const snap = await restGetDoc(path);
        return snap.exists && snap.data ? (snap.data as unknown as StoreSettings) : null;
      } catch {
        return null;
      }
    }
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
  if (!ID_REGEX.test(settings.terminalId.trim())) {
    throw new Error('شناسه پایانه فقط باید شامل حروف انگلیسی، عدد، - یا _ باشد.');
  }

  await callAdminApi('/api/admin/settings', {
    method: 'PUT',
    body: {
      storeName: settings.storeName.trim().slice(0, 100),
      terminalId: settings.terminalId.trim().slice(0, 32),
      defaultVatEnabled: Boolean(settings.defaultVatEnabled),
      vatPercent: Math.max(0, Math.min(30, Number(settings.vatPercent) || 0)),
      receiptFooter: (settings.receiptFooter ?? '').trim().slice(0, 200),
    },
  });
}
