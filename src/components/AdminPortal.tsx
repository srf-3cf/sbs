import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { STORE_NAME, TERMINAL_ID } from '../data/products';
import { fetchAiStoreVisuals } from '../services/aiStudio';
import { fetchStoreSettings } from '../services/storeDb';
import type {
  AdminSubTab,
  ManagerBasketShowcase,
  Receipt,
  StoreSettings,
} from '../types/store';
import {
  adminSubTabToPath,
  navigateToPath,
  parseAdminSubTabFromPath,
} from '../utils/appRoutes';
import DigitalReceiptView from './DigitalReceiptView';

const LazyAdminPanel = lazy(() => import('./AdminPanel'));

interface AdminPortalProps {
  pathname: string;
}

export default function AdminPortal({ pathname }: AdminPortalProps) {
  const {
    user,
    phoneUser,
    authReady,
    roleLoading,
    role,
    isAdmin,
    isStaff,
    isBootstrappedAdmin,
    authError,
    signInWithGoogle,
    signOutUser,
  } = useAuth();

  const [storeSettings, setStoreSettings] = useState<StoreSettings>({
    storeName: STORE_NAME,
    terminalId: TERMINAL_ID,
    defaultVatEnabled: true,
    vatPercent: 10,
    receiptFooter: 'از خرید شما سپاسگزاریم.',
  });
  const [curatedBaskets, setCuratedBaskets] = useState<ManagerBasketShowcase[]>([]);
  const [inspectingReceipt, setInspectingReceipt] = useState<Receipt | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);

  const subTab: AdminSubTab = parseAdminSubTabFromPath(pathname);

  const refreshAdminContext = useCallback(async () => {
    if (!user?.emailVerified || !isStaff) return;
    try {
      const [settings, visuals] = await Promise.all([
        fetchStoreSettings(),
        fetchAiStoreVisuals(),
      ]);
      if (settings) setStoreSettings(settings);
      setCuratedBaskets(visuals.baskets);
    } catch {
      // Keep defaults silently
    }
  }, [isStaff, user]);

  useEffect(() => {
    if (authReady && !roleLoading && user?.emailVerified && isStaff) {
      void refreshAdminContext();
    }
  }, [authReady, roleLoading, user, isStaff, refreshAdminContext]);

  useEffect(() => {
    if (!authReady || roleLoading || !user?.emailVerified || !isStaff) return;
    const adminOnly =
      subTab === 'promos' ||
      subTab === 'orders' ||
      subTab === 'roles' ||
      subTab === 'audit';
    if (adminOnly && !isAdmin) {
      navigateToPath('/admin', true);
    }
  }, [authReady, roleLoading, user, isStaff, isAdmin, subTab]);

  // Gate 1: Wait until Firebase Auth & role checks settle so unauthorized screens never flash
  if (!authReady || roleLoading) {
    return (
      <div className="min-h-screen bg-[#EEF2F0] flex flex-col items-center justify-center gap-3 text-[#5B645E]">
        <Loader2 className="w-7 h-7 animate-spin text-[#0B5D47]" />
        <p className="text-sm font-medium">در حال بررسی نشست و سطح دسترسی مدیریت...</p>
      </div>
    );
  }

  // Gate 2: Dedicated Admin Login Gate (strictly isolated from customer Phone OTP UI)
  if (!user || !user.emailVerified) {
    return (
      <div className="min-h-screen bg-[#EEF2F0] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md store-card rounded-3xl p-7 sm:p-8 space-y-6 animate-pop-in">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#0B5D47] text-white flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-extrabold text-[#14211C]">پنل مدیریت اسکن‌پی</h1>
                <p className="text-xs text-[#5B645E]">مسیر اختصاصی مدیران و پرسنل مجاز</p>
              </div>
            </div>
          </div>

          {phoneUser && (
            <div className="rounded-2xl bg-[#FCF3E3] border border-[#E9D1A1] px-4 py-3 text-xs text-[#7A5012] leading-relaxed">
              شما در بخش مشتریان با شماره موبایل وارد شده‌اید. ورود با شماره موبایل دسترسی مدیریتی ندارد؛ برای ورود به پنل مدیریت، با حساب گوگل مجاز وارد شوید.
            </div>
          )}

          <p className="text-xs sm:text-sm text-[#5B645E] leading-relaxed">
            بخش مدیریت فروشگاه از مسیر خرید کاربران کاملاً جدا شده است. لطفاً برای دسترسی به انبار، قیمت‌گذاری، تخفیف‌ها و گزارش‌های فروش با حساب گوگل تأییدشده وارد شوید.
          </p>

          {authError && (
            <div className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]">
              {authError}
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="btn-store-primary w-full min-h-[50px] px-5 rounded-2xl text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>ورود مدیر / پرسنل با گوگل</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToPath('/')}
              className="w-full min-h-[46px] px-4 rounded-2xl bg-[#FAF7F2] hover:bg-[#EFEAE0] border border-[#E6DFD3] text-[#2E3C36] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              <span>بازگشت به بخش خرید مشتریان</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Gate 3: Strict RBAC Block — Verified Google users without staff/admin privileges never load AdminPanel
  if (!isStaff) {
    return (
      <div className="min-h-screen bg-[#EEF2F0] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg store-card rounded-3xl p-7 sm:p-8 text-center space-y-5 animate-pop-in">
          <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 text-[#B91C1C] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-[#14211C]">
              عدم دسترسی به روت مدیریت (۴۰۳)
            </h1>
            <p className="text-sm text-[#5B645E] mt-2 leading-relaxed">
              حساب <span className="font-mono text-[#14211C]" dir="ltr">{user.email}</span> نقش <strong>مشتری</strong> دارد و مجاز به مشاهده یا تغییر بخش مدیریت فروشگاه نیست.
            </p>
          </div>

          <div className="rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] p-3.5 text-xs text-right space-y-1.5">
            <p className="text-[#5B645E]">شناسه کاربری (UID) برای ثبت دسترسی توسط مدیر ارشد:</p>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[#14211C] truncate" dir="ltr">
                {user.uid}
              </span>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(user.uid);
                  setCopiedUid(true);
                  setTimeout(() => setCopiedUid(false), 2000);
                }}
                className="min-h-[34px] px-2.5 rounded-lg bg-white border border-[#E6DFD3] text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              >
                {copiedUid ? <Check className="w-3.5 h-3.5 text-[#0B5D47]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUid ? 'کپی شد' : 'کپی'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => navigateToPath('/')}
              className="btn-store-primary flex-1 min-h-[46px] px-4 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Store className="w-4 h-4" />
              <span>رفتن به بخش مشتریان</span>
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="min-h-[46px] px-4 rounded-2xl bg-white border border-[#E6DFD3] hover:border-[#B91C1C] text-xs sm:text-sm font-semibold text-[#5B645E] hover:text-[#B91C1C] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>خروج از حساب</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Authorized Admin/Staff Shell (completely isolated from customer storefront)
  return (
    <div className="min-h-screen bg-[#EEF2F0] text-[#14211C] flex flex-col">
      <header className="no-print sticky top-0 z-30 bg-[#0E221B] text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto h-14 sm:h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                setInspectingReceipt(null);
                navigateToPath('/admin');
              }}
              className="flex items-center gap-2 text-base sm:text-lg font-extrabold tracking-tight text-white whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-5 h-5 text-[#F4CA7B] shrink-0" />
              <span>مدیریت اسکن‌پی</span>
            </button>
            <span className="hidden sm:inline-block text-xs text-white/70 truncate">
              {isBootstrappedAdmin
                ? 'مدیر ارشد'
                : role === 'admin'
                  ? 'مدیر فروشگاه'
                  : 'اپراتور / فروشنده'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateToPath('/')}
              className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Store className="w-3.5 h-3.5 text-[#F4CA7B]" />
              <span className="hidden sm:inline">بخش مشتریان</span>
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-red-500/80 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-12">
        {inspectingReceipt ? (
          <DigitalReceiptView
            receipt={inspectingReceipt}
            onBack={() => setInspectingReceipt(null)}
          />
        ) : (
          <Suspense
            fallback={
              <div className="store-card rounded-3xl p-12 flex flex-col items-center justify-center gap-3 text-[#5B645E]">
                <Loader2 className="w-7 h-7 animate-spin text-[#0B5D47]" />
                <p className="text-sm font-medium">در حال بارگذاری پنل مدیریت...</p>
              </div>
            }
          >
            <LazyAdminPanel
              storeSettings={storeSettings}
              curatedBaskets={curatedBaskets}
              initialSubTab={subTab}
              onSubTabChange={(nextTab) => navigateToPath(adminSubTabToPath(nextTab))}
              onBasketsUpdated={setCuratedBaskets}
              onSettingsUpdated={setStoreSettings}
              onCatalogChanged={() => void refreshAdminContext()}
              onInspectReceipt={(r) => setInspectingReceipt(r)}
            />
          </Suspense>
        )}
      </main>
    </div>
  );
}
