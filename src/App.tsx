/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanBarcode,
  ShoppingCart,
  LayoutGrid,
  ReceiptText,
  ShieldCheck,
  LogOut,
  Loader2,
} from 'lucide-react';
import type {
  AppTab,
  CartItem,
  DiscountCode,
  ItemVerifyResult,
  ManagerBasketShowcase,
  PaymentMethod,
  Product,
  Receipt,
  ScanMode,
  StoreSettings,
} from './types/store';
import {
  DEFAULT_PRODUCTS,
  STORE_NAME,
  TERMINAL_ID,
} from './data/products';
import {
  formatNumberFa,
  formatToman,
  playScanBeep,
} from './utils/format';
import { useAuth } from './context/AuthContext';
import {
  fetchActiveProducts,
  fetchReceiptItems,
  fetchReceiptsForUser,
  fetchStoreSettings,
  lookupPromoCode,
  saveProductToCloud,
} from './services/storeDb';
import ScannerPanel from './components/ScannerPanel';
import CartPanel from './components/CartPanel';
import PaymentModal from './components/PaymentModal';
import DigitalReceiptView from './components/DigitalReceiptView';
import UnknownBarcodeModal from './components/UnknownBarcodeModal';
import ItemVerificationModal from './components/ItemVerificationModal';
import CatalogPanel from './components/CatalogPanel';
import ReceiptsHistoryPanel from './components/ReceiptsHistoryPanel';
import AdminPanel from './components/AdminPanel';
import CuratedBasketsSection from './components/CuratedBasketsSection';
import AuthModal from './components/AuthModal';
import AuthGate from './components/AuthGate';
import { fetchAiStoreVisuals, generateAiProductImage } from './services/aiStudio';
import { STORE_HERO_IMAGE } from './utils/storeVisuals';

const STORAGE_KEYS = {
  customProducts: 'scanpay_custom_products_v1',
  cart: 'scanpay_cart_v1',
  sound: 'scanpay_sound_v1',
  scanMode: 'scanpay_scan_mode_v1',
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const {
    user,
    phoneSessionToken,
    isAuthenticated,
    authReady,
    isStaff,
    isAdmin,
    displayIdentity,
    walletBalance,
    signOutUser,
    syncLocalWalletBalance,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AppTab>('scanner');

  const [cloudProducts, setCloudProducts] = useState<Product[]>([]);
  const [customProducts, setCustomProducts] = useState<Product[]>(() =>
    readJson<Product[]>(STORAGE_KEYS.customProducts, [])
  );
  const [cart, setCart] = useState<CartItem[]>(() =>
    readJson<CartItem[]>(STORAGE_KEYS.cart, [])
  );
  const [cloudReceipts, setCloudReceipts] = useState<Receipt[]>([]);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    readJson<boolean>(STORAGE_KEYS.sound, true)
  );
  const [scanMode, setScanMode] = useState<ScanMode>(() => {
    const saved = readJson<string>(STORAGE_KEYS.scanMode, 'express');
    return saved === 'verify' ? 'verify' : 'express';
  });
  const [storeSettings, setStoreSettings] = useState<StoreSettings>({
    storeName: STORE_NAME,
    terminalId: TERMINAL_ID,
    defaultVatEnabled: true,
    vatPercent: 10,
    receiptFooter: 'از خرید شما سپاسگزاریم.',
  });

  const [appliedDiscount, setAppliedDiscount] = useState<DiscountCode | null>(null);
  const [showPayment, setShowPayment] = useState<boolean>(false);
  const checkoutRequestIdRef = useRef<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);
  const [authModalDefaultTab, setAuthModalDefaultTab] = useState<'phone' | 'google'>('phone');
  const [activeReceipt, setActiveReceipt] = useState<Receipt | null>(null);
  const [viewingHistoryReceipt, setViewingHistoryReceipt] = useState<Receipt | null>(null);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [pendingVerification, setPendingVerification] = useState<Product | null>(null);
  const [curatedBaskets, setCuratedBaskets] = useState<ManagerBasketShowcase[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [lastRecognizedItem, setLastRecognizedItem] = useState<{
    product: Product;
    timestamp: number;
  } | null>(null);
  const [lastScanFeedback, setLastScanFeedback] = useState<{
    barcode: string;
    name: string;
    price?: number;
    found: boolean;
    timestamp: number;
  } | null>(null);

  const showTempNotice = (msg: string) => {
    setSyncNotice(msg);
    setTimeout(() => setSyncNotice(null), 3500);
  };

  // Load public catalog & settings only after authenticated sign-in
  const refreshCloudCatalog = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const [prods, settings] = await Promise.all([
        fetchActiveProducts(),
        fetchStoreSettings(),
      ]);
      if (prods.length > 0) setCloudProducts(prods);
      if (settings) {
        setStoreSettings(settings);
      }
    } catch {
      // Keep local fallback catalog silently if offline or empty
    }
  }, [isAuthenticated]);

  const refreshAiVisuals = useCallback(async () => {
    const payload = await fetchAiStoreVisuals();
    setCuratedBaskets(payload.baskets);
  }, []);

  useEffect(() => {
    void refreshAiVisuals();
  }, [refreshAiVisuals]);

  useEffect(() => {
    if (authReady && isAuthenticated) {
      void refreshCloudCatalog();
    }
  }, [authReady, isAuthenticated, refreshCloudCatalog]);

  // Reset transient workspace state when user signs out or loses staff access
  useEffect(() => {
    if (!authReady) return;
    if (!isAuthenticated) {
      setActiveTab('scanner');
      setActiveReceipt(null);
      setViewingHistoryReceipt(null);
      setShowPayment(false);
      setShowAuthModal(false);
      setUnknownBarcode(null);
      setPendingVerification(null);
      setLastRecognizedItem(null);
      setCart([]);
      setAppliedDiscount(null);
      setCloudReceipts([]);
      return;
    }
    if (!isStaff && activeTab === 'admin') {
      setActiveTab('scanner');
    }
  }, [authReady, isAuthenticated, isStaff, activeTab]);

  // Load signed-in buyer's own receipts (Firestore for Google users, Bearer /api/receipts for Phone OTP users)
  const refreshUserReceipts = useCallback(async () => {
    if (!authReady || !isAuthenticated) {
      setCloudReceipts([]);
      return;
    }
    if (user?.emailVerified) {
      try {
        const list = await fetchReceiptsForUser(user.uid);
        setCloudReceipts(list);
      } catch {
        setCloudReceipts([]);
      }
      return;
    }
    if (phoneSessionToken) {
      try {
        const res = await fetch('/api/receipts', {
          headers: { Authorization: `Bearer ${phoneSessionToken}` },
        });
        if (res.ok) {
          const data = (await res.json()) as { ok?: boolean; receipts?: Receipt[] };
          if (data.ok && Array.isArray(data.receipts)) {
            setCloudReceipts(data.receipts);
            return;
          }
        }
      } catch {
        // Fallback to local cache
      }
    }
    setCloudReceipts([]);
  }, [authReady, isAuthenticated, user, phoneSessionToken]);

  useEffect(() => {
    void refreshUserReceipts();
  }, [refreshUserReceipts]);

  // Persist local session caches
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.customProducts, JSON.stringify(customProducts));
    } catch { /* ignore */ }
  }, [customProducts]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.cart, JSON.stringify(cart));
    } catch { /* ignore */ }
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.sound, JSON.stringify(soundEnabled));
    } catch { /* ignore */ }
  }, [soundEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.scanMode, JSON.stringify(scanMode));
    } catch { /* ignore */ }
  }, [scanMode]);

  // Combine cloud catalog (source of truth) with local fallback if cloud not yet seeded
  const allProducts = useMemo(() => {
    if (cloudProducts.length > 0) {
      const cloudMap = new Map(cloudProducts.map((p) => [p.barcode, p]));
      const localsOnly = customProducts.filter((p) => !cloudMap.has(p.barcode));
      return [...cloudProducts, ...localsOnly];
    }
    return [...customProducts, ...DEFAULT_PRODUCTS];
  }, [cloudProducts, customProducts]);

  // Receipts sorted newest-first directly from Firestore
  const allReceipts = useMemo(
    () => [...cloudReceipts].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    [cloudReceipts]
  );

  // Totals calculation
  const totalCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );
  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
    [cart]
  );
  const discountAmount = useMemo(() => {
    if (!appliedDiscount || subtotal < appliedDiscount.minTotal) return 0;
    return appliedDiscount.type === 'percent'
      ? Math.round((subtotal * appliedDiscount.value) / 100)
      : Math.min(appliedDiscount.value, subtotal);
  }, [appliedDiscount, subtotal]);
  const vatEnabled = storeSettings.defaultVatEnabled;
  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const vatAmount = vatEnabled ? Math.round((taxableAmount * storeSettings.vatPercent) / 100) : 0;
  const finalTotal = taxableAmount + vatAmount;

  useEffect(() => {
    checkoutRequestIdRef.current = null;
  }, [cart, appliedDiscount?.code, vatEnabled]);

  useEffect(() => {
    if (appliedDiscount && subtotal < appliedDiscount.minTotal) {
      setAppliedDiscount(null);
    }
  }, [appliedDiscount, subtotal]);

  const addProductToCart = useCallback((product: Product, qty = 1) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.barcode === product.barcode);
      if (existing) {
        return prev.map((i) =>
          i.product.barcode === product.barcode
            ? { ...i, quantity: i.quantity + qty }
            : i
        );
      }
      return [{ product, quantity: qty }, ...prev];
    });
  }, []);

  const handleAddCuratedBasketToCart = useCallback(
    (basket: ManagerBasketShowcase) => {
      if (basket.items.length === 0) return;
      setCart((prev) => {
        const next = [...prev];
        for (const basketItem of basket.items) {
          const catalogProd = allProducts.find((p) => p.barcode === basketItem.barcode);
          const product: Product = catalogProd ?? {
            barcode: basketItem.barcode,
            name: basketItem.name,
            brand: basketItem.brand,
            category: basketItem.category,
            unit: basketItem.unit,
            price: basketItem.price,
          };
          const idx = next.findIndex((c) => c.product.barcode === product.barcode);
          if (idx >= 0) {
            next[idx] = { ...next[idx], quantity: next[idx].quantity + basketItem.quantity };
          } else {
            next.unshift({ product, quantity: basketItem.quantity });
          }
        }
        return next;
      });
      if (soundEnabled) playScanBeep(true);
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([40, 30, 60]);
      }
      showTempNotice(`سبد «${basket.title}» با موفقیت به سبد خرید اضافه شد.`);
    },
    [allProducts, soundEnabled]
  );

  const getVerifyAuthToken = useCallback(async (): Promise<string | null> => {
    if (phoneSessionToken) return phoneSessionToken;
    if (user) {
      try {
        return await user.getIdToken();
      } catch {
        return null;
      }
    }
    return null;
  }, [phoneSessionToken, user]);

  // Direct 1-tap item selection from Catalog, Quick Suggestions, or Curated Baskets — zero scan interruption
  const handleQuickSelectProduct = useCallback(
    (barcode: string) => {
      const product = allProducts.find((p) => p.barcode === barcode);
      if (!product) {
        if (soundEnabled) playScanBeep(false);
        showTempNotice('اطلاعات این کالا در کاتالوگ پیدا نشد.');
        return;
      }
      addProductToCart(product);
      if (soundEnabled) playScanBeep(true);
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(35);
      }
      const now = Date.now();
      setLastRecognizedItem({ product, timestamp: now });
      setLastScanFeedback({
        barcode: product.barcode,
        name: product.name,
        price: product.price,
        found: true,
        timestamp: now,
      });
      showTempNotice(`«${product.name}» سریع به سبد خرید اضافه شد.`);
    },
    [addProductToCart, allProducts, soundEnabled]
  );

  const handleBarcodeDetected = useCallback(
    (barcode: string) => {
      // Do not queue another scan while camera verification modal is open
      if (pendingVerification) return;

      const product = allProducts.find((p) => p.barcode === barcode);
      if (product) {
        if (soundEnabled) playScanBeep(true);
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate(40);
        }
        const now = Date.now();
        setLastRecognizedItem({ product, timestamp: now });

        if (scanMode === 'express') {
          // Express Mode: Instant product recognition + direct cart addition without blocking modal
          addProductToCart(product);
          setLastScanFeedback({
            barcode: product.barcode,
            name: `${product.name} (تشخیص فوری)`,
            price: product.price,
            found: true,
            timestamp: now,
          });
          return;
        }

        // Camera Anti-Fraud Mode: open auto-capturing 2-step verification modal
        setPendingVerification(product);
      } else {
        if (soundEnabled) playScanBeep(false);
        setLastScanFeedback({
          barcode,
          name: isStaff ? 'بارکد جدید' : 'کالا در سیستم ثبت نشده — به فروشنده اطلاع دهید',
          found: false,
          timestamp: Date.now(),
        });
        if (isStaff) {
          setUnknownBarcode(barcode);
        }
      }
    },
    [addProductToCart, allProducts, isStaff, pendingVerification, scanMode, soundEnabled]
  );

  const handleItemVerified = useCallback(
    (product: Product, result: ItemVerifyResult) => {
      addProductToCart(product);
      if (soundEnabled) playScanBeep(true);
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([45, 35, 65]);
      }
      setLastScanFeedback({
        barcode: product.barcode,
        name: `تأیید و افزوده شد (${result.detectedObject})`,
        price: product.price,
        found: true,
        timestamp: Date.now(),
      });
    },
    [addProductToCart, soundEnabled]
  );

  const handleItemRejected = useCallback(
    (product: Product, result: ItemVerifyResult) => {
      if (soundEnabled) playScanBeep(false);
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([120, 60, 120]);
      }
      setLastScanFeedback({
        barcode: product.barcode,
        name:
          result.verdict === 'mismatch'
            ? `هشدار عدم تطابق: «${result.detectedObject}» با «${product.name}» هم‌خوان نیست`
            : `تصویر برای تأیید «${product.name}» واضح نبود`,
        found: false,
        timestamp: Date.now(),
      });
    },
    [soundEnabled]
  );

  const handleSaveUnknownAndAdd = async (product: Product) => {
    // If signed in as staff/admin, persist directly into Firestore database
    if (isStaff && user?.emailVerified) {
      try {
        await saveProductToCloud(
          {
            barcode: product.barcode,
            name: product.name,
            brand: product.brand,
            category: product.category,
            unit: product.unit,
            price: product.price,
            stock: 20,
            isActive: true,
          },
          false
        );
        await refreshCloudCatalog();
        showTempNotice(`کالای «${product.name}» در دیتابیس فروشگاه ثبت شد.`);
      } catch {
        setCustomProducts((prev) => [product, ...prev]);
      }
    } else {
      setCustomProducts((prev) => [product, ...prev]);
    }
    addProductToCart(product);
    setUnknownBarcode(null);
    if (soundEnabled) playScanBeep(true);
    setLastScanFeedback({
      barcode: product.barcode,
      name: product.name,
      price: product.price,
      found: true,
      timestamp: Date.now(),
    });
  };

  const handleUpdateQuantity = (barcode: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.product.barcode === barcode
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleRemoveItem = (barcode: string) => {
    setCart((prev) => prev.filter((item) => item.product.barcode !== barcode));
  };

  const handleClearCart = () => {
    setCart([]);
    setAppliedDiscount(null);
  };

  const handleConfirmPayment = async (paymentMethod: PaymentMethod): Promise<void> => {
    const authToken = phoneSessionToken || (user ? await user.getIdToken() : null);
    if (!authToken) {
      throw new Error('نشست کاربری معتبر نیست. لطفاً دوباره وارد حساب کاربری خود شوید.');
    }

    if (!checkoutRequestIdRef.current) {
      checkoutRequestIdRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `req_${crypto.randomUUID().replace(/-/g, '')}`
          : `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    const requestId = checkoutRequestIdRef.current;

    const payload = {
      requestId,
      items: cart.map((item) => ({
        barcode: item.product.barcode,
        quantity: item.quantity,
      })),
      discountCode: appliedDiscount?.code ?? null,
      paymentMethod,
    };

    const res = await fetch('/api/receipts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(payload),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      receipt?: Receipt;
      walletBalance?: number;
    };

    if (!res.ok || !data.ok || !data.receipt) {
      throw new Error(data.error || 'ثبت تراکنش و صدور رسید ناموفق بود.');
    }

    const serverReceipt = data.receipt;
    checkoutRequestIdRef.current = null;

    if (typeof data.walletBalance === 'number') {
      syncLocalWalletBalance(data.walletBalance);
    } else if (paymentMethod === 'wallet') {
      syncLocalWalletBalance(Math.max(0, walletBalance - serverReceipt.total));
    }

    setCloudReceipts((prev) => [
      serverReceipt,
      ...prev.filter((r) => r.id !== serverReceipt.id),
    ]);
    setCart([]);
    setAppliedDiscount(null);
    setShowPayment(false);
    setActiveReceipt(serverReceipt);
    void refreshUserReceipts();
    void refreshCloudCatalog();
    showTempNotice('رسید دیجیتال با موفقیت در دیتابیس ثبت و موجودی انبار به‌روزرسانی شد.');
    if (soundEnabled) playScanBeep(true);
  };

  const handleOpenHistoryReceipt = async (receipt: Receipt) => {
    if (receipt.items.length === 0 && receipt.isCloudSynced) {
      try {
        if (user?.emailVerified) {
          const items = await fetchReceiptItems(receipt.id);
          setViewingHistoryReceipt({ ...receipt, items });
          return;
        }
        if (phoneSessionToken) {
          const res = await fetch(`/api/receipts/${encodeURIComponent(receipt.id)}/items`, {
            headers: { Authorization: `Bearer ${phoneSessionToken}` },
          });
          if (res.ok) {
            const data = (await res.json()) as { ok?: boolean; items?: CartItem[] };
            if (data.ok && Array.isArray(data.items)) {
              setViewingHistoryReceipt({ ...receipt, items: data.items });
              return;
            }
          }
        }
      } catch {
        // Fallback to showing summary receipt
      }
    }
    setViewingHistoryReceipt(receipt);
  };

  const handleTabChange = (tab: AppTab) => {
    setActiveTab(tab);
    setActiveReceipt(null);
    setViewingHistoryReceipt(null);
  };

  const sampleProducts = useMemo(() => allProducts.slice(0, 6), [allProducts]);

  // Gate 1: Waiting for Firebase auth state initialization
  if (!authReady) {
    return (
      <div className="min-h-screen bg-store-canvas flex flex-col items-center justify-center gap-3 text-[#5B645E]">
        <Loader2 className="w-7 h-7 animate-spin text-[#0B5D47]" />
        <p className="text-sm font-medium">در حال بررسی نشست کاربری...</p>
      </div>
    );
  }

  // Gate 2: Mandatory phone OTP sign-in before scanning, purchasing, or showing any role panels
  if (!isAuthenticated) {
    return <AuthGate storeName={storeSettings.storeName} />;
  }

  return (
    <div className="min-h-screen bg-store-canvas text-[#14211C] flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="no-print sticky top-0 z-30 bg-[#FAF7F2]/88 backdrop-blur-lg border-b border-[#E6DFD3]">
        <div className="max-w-7xl mx-auto h-14 sm:h-16 px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleTabChange('scanner')}
            className="text-lg sm:text-xl font-extrabold tracking-tight text-[#0B5D47] whitespace-nowrap shrink-0 cursor-pointer"
          >
            اسکن‌پی
          </button>

          {/* Zone 2: Clean Desktop Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5B645E]">
            <button
              type="button"
              onClick={() => handleTabChange('scanner')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                activeTab === 'scanner' && !activeReceipt
                  ? 'text-[#0B5D47] border-[#0B5D47] font-semibold'
                  : 'border-transparent hover:text-[#14211C]'
              }`}
            >
              اسکنر
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('cart')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 tabular-nums ${
                activeTab === 'cart' && !activeReceipt
                  ? 'text-[#0B5D47] border-[#0B5D47] font-semibold'
                  : 'border-transparent hover:text-[#14211C]'
              }`}
            >
              {totalCount > 0 ? `سبد خرید (${formatNumberFa(totalCount)})` : 'سبد خرید'}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('catalog')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                activeTab === 'catalog' && !activeReceipt
                  ? 'text-[#0B5D47] border-[#0B5D47] font-semibold'
                  : 'border-transparent hover:text-[#14211C]'
              }`}
            >
              کاتالوگ کالا
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('receipts')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 tabular-nums ${
                activeTab === 'receipts' && !activeReceipt
                  ? 'text-[#0B5D47] border-[#0B5D47] font-semibold'
                  : 'border-transparent hover:text-[#14211C]'
              }`}
            >
              {allReceipts.length > 0 ? `رسیدها (${formatNumberFa(allReceipts.length)})` : 'رسیدها'}
            </button>
            {isStaff && (
              <button
                type="button"
                onClick={() => handleTabChange('admin')}
                className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                  activeTab === 'admin' && !activeReceipt
                    ? 'text-[#0B5D47] border-[#0B5D47] font-semibold'
                    : 'border-transparent hover:text-[#14211C]'
                }`}
              >
                {isAdmin ? 'مدیریت فروشگاه' : 'پنل فروشنده'}
              </button>
            )}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                if (cart.length > 0) {
                  setShowPayment(true);
                } else {
                  setAuthModalDefaultTab('phone');
                  setShowAuthModal(true);
                }
              }}
              className="btn-store-primary min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap tabular-nums"
            >
              {cart.length > 0
                ? `پرداخت · ${formatToman(finalTotal)}`
                : (displayIdentity || 'حساب کاربری')}
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-24 md:pb-12">
        {syncNotice && (
          <div className="no-print mb-4 px-4 py-3 rounded-2xl bg-[#0B5D47]/[0.08] border border-[#0B5D47]/20 text-xs sm:text-sm font-medium text-[#0B5D47] animate-pop-in">
            {syncNotice}
          </div>
        )}

        {activeReceipt ? (
          <div className="animate-fade-up">
            <DigitalReceiptView
              receipt={activeReceipt}
              onNewPurchase={() => {
                setActiveReceipt(null);
                setActiveTab('scanner');
              }}
            />
          </div>
        ) : activeTab === 'scanner' ? (
          <div className="space-y-5 animate-fade-up">
            {/* Compact Storefront Campaign Strip */}
            <div className="relative rounded-3xl overflow-hidden bg-[#0E221B] min-h-[126px] sm:min-h-[144px] flex items-center px-5 sm:px-8 py-5 store-card border-0">
              <img
                src={STORE_HERO_IMAGE}
                alt={storeSettings.storeName}
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover object-center opacity-75"
              />
              <div
                className="absolute inset-0 bg-gradient-to-l from-[#0B221A]/92 via-[#0B221A]/75 to-[#0B221A]/35"
                aria-hidden="true"
              />
              <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-3 w-full">
                <div className="max-w-xl">
                  <p className="text-[11px] sm:text-xs font-medium text-[#F4CA7B]">
                    {storeSettings.storeName} · پایانه {storeSettings.terminalId}
                  </p>
                  <h1 className="text-lg sm:text-2xl font-extrabold text-white mt-1 leading-snug">
                    خرید هوشمند، بدون صف و با رسید لحظه‌ای
                  </h1>
                  <p className="text-xs sm:text-sm text-white/75 mt-1 hidden sm:block">
                    بارکد کالا را اسکن کنید یا از پیشنهادهای سریع پایین سبدتان را تکمیل نمایید.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleTabChange('catalog')}
                  className="self-start sm:self-end min-h-[38px] px-4 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/25 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  مشاهده همه کالاها ({formatNumberFa(allProducts.length)})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <div className="lg:col-span-7">
                <ScannerPanel
                  onBarcodeDetected={handleBarcodeDetected}
                  onQuickSelectProduct={handleQuickSelectProduct}
                  scanMode={scanMode}
                  onScanModeChange={setScanMode}
                  soundEnabled={soundEnabled}
                  onToggleSound={() => setSoundEnabled((s) => !s)}
                  sampleProducts={sampleProducts}
                  lastScanFeedback={lastScanFeedback}
                  lastRecognizedItem={lastRecognizedItem}
                  onRequestVisualVerify={(prod) => setPendingVerification(prod)}
                  isPaused={Boolean(pendingVerification)}
                />
              </div>
              <div className="lg:col-span-5">
                <CartPanel
                  items={cart}
                  onUpdateQuantity={handleUpdateQuantity}
                  onRemoveItem={handleRemoveItem}
                  onClearCart={handleClearCart}
                  appliedDiscount={appliedDiscount}
                  onApplyDiscount={setAppliedDiscount}
                  onLookupPromo={lookupPromoCode}
                  vatEnabled={vatEnabled}
                  vatPercent={storeSettings.vatPercent}
                  onProceedToCheckout={() => setShowPayment(true)}
                />
              </div>
            </div>

            <CuratedBasketsSection
              baskets={curatedBaskets}
              onAddBasketToCart={handleAddCuratedBasketToCart}
              onAddSingleItem={handleQuickSelectProduct}
            />
          </div>
        ) : activeTab === 'cart' ? (
          <CartPanel
            items={cart}
            onUpdateQuantity={handleUpdateQuantity}
            onRemoveItem={handleRemoveItem}
            onClearCart={handleClearCart}
            appliedDiscount={appliedDiscount}
            onApplyDiscount={setAppliedDiscount}
            onLookupPromo={lookupPromoCode}
            vatEnabled={vatEnabled}
            vatPercent={storeSettings.vatPercent}
            onProceedToCheckout={() => setShowPayment(true)}
            onGoToScanner={() => handleTabChange('scanner')}
            isStandalone={true}
          />
        ) : activeTab === 'catalog' ? (
          <CatalogPanel
            products={allProducts}
            canManage={isStaff}
            onAddToCart={handleQuickSelectProduct}
            onAddProduct={async (prod, autoAiImage) => {
              if (isStaff && user?.emailVerified) {
                try {
                  await saveProductToCloud(
                    {
                      barcode: prod.barcode,
                      name: prod.name,
                      brand: prod.brand,
                      category: prod.category,
                      unit: prod.unit,
                      price: prod.price,
                      stock: prod.stock ?? 20,
                      isActive: true,
                    },
                    false
                  );
                  let aiNote = '';
                  if (autoAiImage) {
                    try {
                      const idToken = await user.getIdToken();
                      const aiRes = await generateAiProductImage({
                        idToken,
                        barcode: prod.barcode,
                        name: prod.name,
                        brand: prod.brand,
                        category: prod.category,
                        unit: prod.unit,
                      });
                      if (aiRes.ok) {
                        aiNote = ' و تصویر محصول با هوش مصنوعی ساخته شد.';
                      } else if (aiRes.error) {
                        aiNote = ` (${aiRes.error})`;
                      }
                    } catch {
                      // Non-blocking fallback
                    }
                  }
                  await refreshCloudCatalog();
                  showTempNotice(`کالای «${prod.name}» در دیتابیس ابری ذخیره شد${aiNote}`);
                  return;
                } catch {
                  // Fallback to local
                }
              }
              setCustomProducts((prev) => [prod, ...prev]);
            }}
            onDeleteCustomProduct={(barcode) =>
              setCustomProducts((prev) => prev.filter((p) => p.barcode !== barcode))
            }
          />
        ) : activeTab === 'admin' && isStaff ? (
          <div className="space-y-4">
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="min-h-[38px] px-3.5 rounded-xl bg-white border border-[#E6DFD3] hover:border-[#B91C1C] text-xs font-semibold text-[#5B645E] hover:text-[#B91C1C] flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>خروج از حساب ({displayIdentity})</span>
              </button>
            </div>
            <AdminPanel
              storeSettings={storeSettings}
              curatedBaskets={curatedBaskets}
              onBasketsUpdated={setCuratedBaskets}
              onSettingsUpdated={(s) => {
                setStoreSettings(s);
              }}
              onCatalogChanged={() => void refreshCloudCatalog()}
              onInspectReceipt={(r) => {
                setActiveReceipt(r);
              }}
            />
          </div>
        ) : viewingHistoryReceipt ? (
          <DigitalReceiptView
            receipt={viewingHistoryReceipt}
            onBack={() => setViewingHistoryReceipt(null)}
          />
        ) : (
          <ReceiptsHistoryPanel
            receipts={allReceipts}
            onSelectReceipt={(r) => void handleOpenHistoryReceipt(r)}
            onGoToScanner={() => handleTabChange('scanner')}
          />
        )}
      </main>

      {/* Mobile Bottom Thumb-Zone Navigation (strictly role-scoped) */}
      <nav
        aria-label="منوی موبایل"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#FAF7F2]/94 backdrop-blur-lg border-t border-[#E6DFD3] pb-safe"
      >
        <div className={`grid ${isStaff ? 'grid-cols-5' : 'grid-cols-4'} h-16 items-center`}>
          {[
            { id: 'scanner' as AppTab, label: 'اسکنر', Icon: ScanBarcode },
            {
              id: 'cart' as AppTab,
              label: totalCount > 0 ? `سبد (${formatNumberFa(totalCount)})` : 'سبد',
              Icon: ShoppingCart,
            },
            { id: 'catalog' as AppTab, label: 'کاتالوگ', Icon: LayoutGrid },
            { id: 'receipts' as AppTab, label: 'رسیدها', Icon: ReceiptText },
            ...(isStaff ? [{ id: 'admin' as AppTab, label: 'مدیریت', Icon: ShieldCheck }] : []),
          ].map(({ id, label, Icon }) => {
            const active = activeTab === id && !activeReceipt;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleTabChange(id)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-[#0B5D47]' : 'text-[#5B645E]'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.25 : 1.75} />
                <span className="text-[11px] font-medium whitespace-nowrap">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Payment Checkout Modal */}
      {showPayment && (
        <PaymentModal
          total={finalTotal}
          itemCount={totalCount}
          walletBalance={walletBalance}
          onClose={() => setShowPayment(false)}
          onConfirmPayment={handleConfirmPayment}
        />
      )}

      {/* Unknown Scanned Barcode Registration Modal */}
      {unknownBarcode && (
        <UnknownBarcodeModal
          barcode={unknownBarcode}
          onClose={() => setUnknownBarcode(null)}
          onSaveAndAdd={handleSaveUnknownAndAdd}
        />
      )}

      {/* Step 2 Anti-Fraud Object Detection Verification Modal */}
      {pendingVerification && (
        <ItemVerificationModal
          product={pendingVerification}
          getAuthToken={getVerifyAuthToken}
          onVerified={handleItemVerified}
          onRejected={handleItemRejected}
          onQuickApprove={(prod) => {
            addProductToCart(prod);
            if (soundEnabled) playScanBeep(true);
            setLastScanFeedback({
              barcode: prod.barcode,
              name: `${prod.name} (تأیید سریع کاتالوگ)`,
              price: prod.price,
              found: true,
              timestamp: Date.now(),
            });
          }}
          onCancel={() => setPendingVerification(null)}
        />
      )}

      {/* Phone OTP + Google Sign-In Modal */}
      {showAuthModal && (
        <AuthModal
          defaultTab={authModalDefaultTab}
          onClose={() => setShowAuthModal(false)}
        />
      )}
    </div>
  );
}
