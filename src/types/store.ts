export type CustomerTab = 'scanner' | 'cart' | 'catalog' | 'receipts';
export type AppTab = CustomerTab;
export type AdminSubTab = 'products' | 'aiStudio' | 'promos' | 'orders' | 'roles' | 'audit';

export type ScanMode = 'express' | 'verify';

export type UserRole = 'admin' | 'staff' | 'customer';

export type ProductCategory =
  | 'لبنیات'
  | 'نوشیدنی'
  | 'خواربار'
  | 'تنقلات'
  | 'بهداشتی'
  | 'نان و صبحانه'
  | 'سایر';

export interface Product {
  barcode: string;
  name: string;
  brand: string;
  category: ProductCategory;
  unit: string;
  price: number; // Toman
  stock?: number;
  sku?: string;
  description?: string;
  isActive?: boolean;
  isCustom?: boolean;
  createdBy?: string;
  updatedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export type PaymentMethod = 'card' | 'wallet' | 'qr';

export interface DiscountCode {
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  label: string;
  minTotal: number;
  isActive?: boolean;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Receipt {
  id: string;
  receiptNumber?: string;
  requestId?: string;
  ownerId?: string;
  ownerEmail?: string;
  ownerPhone?: string;
  trackingCode: string;
  terminalId: string;
  createdAt: string; // ISO display string
  itemCount?: number;
  items: CartItem[];
  subtotal: number;
  discountCode?: string;
  discountAmount: number;
  vatEnabled: boolean;
  vatAmount: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentLabel: string;
  cardMasked?: string;
  bankName?: string;
  storeName: string;
  customerNote?: string;
  status?: 'paid' | 'refunded';
  isCloudSynced?: boolean;
}

export interface RoleEntry {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'staff';
  addedBy: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorEmail: string;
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
    | 'seed_catalog';
  targetType: 'product' | 'promo' | 'receipt' | 'role' | 'settings' | 'catalog';
  targetId: string;
  summary: string;
  createdAtIso?: string;
}

export interface StoreSettings {
  storeName: string;
  terminalId: string;
  defaultVatEnabled: boolean;
  vatPercent: number;
  receiptFooter?: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface ItemVerifyResult {
  matched: boolean;
  verdict: 'match' | 'mismatch' | 'unclear';
  confidence: number;
  detectedObject: string;
  detectedCategory: string;
  reason: string;
  fraudRisk: 'low' | 'medium' | 'high';
  boundingBox?: [number, number, number, number];
}

export type BasketStylePreset =
  | 'wicker-morning'
  | 'marble-botanical'
  | 'emerald-gift'
  | 'artisan-wood';

export interface ManagerBasketItem {
  barcode: string;
  name: string;
  brand: string;
  category: ProductCategory;
  unit: string;
  price: number;
  quantity: number;
}

export interface ManagerBasketShowcase {
  id: string;
  title: string;
  subtitle?: string;
  stylePreset: BasketStylePreset;
  heroImageUrl: string;
  items: ManagerBasketItem[];
  totalPrice: number;
  createdByEmail?: string;
  createdAt: string;
}

export interface AiStoreVisualsPayload {
  productImages: Record<string, string>;
  baskets: ManagerBasketShowcase[];
}
