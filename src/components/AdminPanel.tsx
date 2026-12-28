import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ShieldCheck,
  Package,
  Tag,
  ReceiptText,
  Users,
  ScrollText,
  Plus,
  Pencil,
  Trash2,
  ScanBarcode,
  X,
  Search,
  Database,
  LogIn,
  Copy,
  Check,
  RefreshCw,
  RotateCcw,
  Lock,
  Sparkles,
  Wand2,
  ShoppingBag,
  Minus,
  Loader2,
  Image as ImageIcon,
  FileSpreadsheet,
  Upload,
  Download,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  bulkImportProductsToCloud,
  deleteProductFromCloud,
  deletePromoCodeFromCloud,
  fetchAllProductsForStaff,
  fetchAllPromoCodes,
  fetchAllReceiptsForAdmin,
  fetchAuditLogs,
  fetchReceiptItems,
  fetchRolesCollection,
  grantRoleInCloud,
  refundReceiptInCloud,
  revokeRoleInCloud,
  saveProductToCloud,
  savePromoCodeToCloud,
  saveStoreSettingsToCloud,
  seedInitialCatalogToCloud,
} from '../services/storeDb';
import {
  deleteAiBasketShowcase,
  fetchAiStoreVisuals,
  generateAiBasketShowcase,
  generateAiProductImage,
} from '../services/aiStudio';
import { CATEGORIES } from '../data/products';
import type {
  AdminSubTab,
  AuditLog,
  BasketStylePreset,
  DiscountCode,
  ManagerBasketItem,
  ManagerBasketShowcase,
  Product,
  ProductCategory,
  Receipt,
  RoleEntry,
  StoreSettings,
} from '../types/store';
import {
  formatDateTimeFa,
  formatNumberFa,
  formatReceiptNumber,
  formatToman,
  toEnglishDigits,
} from '../utils/format';
import {
  downloadExcelProductTemplate,
  parseExcelProductsFile,
  type ExcelParseResult,
} from '../utils/excelProducts';
import { getProductVisual } from '../utils/storeVisuals';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
import BarcodeSvg, { computeEan13CheckDigit } from './BarcodeSvg';
import CategoryThumb from './CategoryThumb';

const BASKET_STYLE_OPTIONS: Array<{
  id: BasketStylePreset;
  label: string;
  desc: string;
}> = [
  {
    id: 'wicker-morning',
    label: 'سبد حصیری صبحگاهی',
    desc: 'چیدمان در سبد حصیری دست‌بافت روی پارچه کتان کرم با نور طبیعی صبح',
  },
  {
    id: 'marble-botanical',
    label: 'سنگ مرمر و گیاه',
    desc: 'چیدمان ادیتوریال و مجله‌ای روی کانتر مرمر کرم با برگ‌های اکالیپتوس',
  },
  {
    id: 'emerald-gift',
    label: 'جعبه هدیه زمردی',
    desc: 'بسته‌بندی لوکس زمردی با روبان ساتن و نور گرم زعفرانی برای هدیه',
  },
  {
    id: 'artisan-wood',
    label: 'پیشخوان چوبی فروشگاه',
    desc: 'چیدمان گرم روی تخته چوب بلوط کنار ظروف سرامیکی سوپرمارکت',
  },
];

interface AdminPanelProps {
  storeSettings: StoreSettings;
  curatedBaskets?: ManagerBasketShowcase[];
  initialSubTab?: AdminSubTab;
  onSubTabChange?: (tab: AdminSubTab) => void;
  onBasketsUpdated?: (baskets: ManagerBasketShowcase[]) => void;
  onSettingsUpdated: (settings: StoreSettings) => void;
  onCatalogChanged: () => void;
  onInspectReceipt: (receipt: Receipt) => void;
}

export default function AdminPanel({
  storeSettings,
  curatedBaskets = [],
  initialSubTab = 'products',
  onSubTabChange,
  onBasketsUpdated,
  onSettingsUpdated,
  onCatalogChanged,
  onInspectReceipt,
}: AdminPanelProps) {
  const {
    user,
    role,
    isAdmin,
    isStaff,
    isBootstrappedAdmin,
    authError,
    signInWithGoogle,
  } = useAuth();

  const [subTab, setSubTab] = useState<AdminSubTab>(initialSubTab);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: 'ok' | 'err' } | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);

  // Data states
  const [products, setProducts] = useState<Product[]>([]);
  const [promos, setPromos] = useState<DiscountCode[]>([]);
  const [orders, setOrders] = useState<Receipt[]>([]);
  const [adminsList, setAdminsList] = useState<RoleEntry[]>([]);
  const [staffList, setStaffList] = useState<RoleEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Filters & search
  const [productQuery, setProductQuery] = useState('');
  const [productCat, setProductCat] = useState<'همه' | ProductCategory>('همه');
  const [confirmDeleteBarcode, setConfirmDeleteBarcode] = useState<string | null>(null);
  const [confirmDeletePromo, setConfirmDeletePromo] = useState<string | null>(null);
  const [confirmRefundId, setConfirmRefundId] = useState<string | null>(null);

  // Product modal state
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [barcodePreview, setBarcodePreview] = useState<Product | null>(null);
  const [pBarcode, setPBarcode] = useState('');
  const [pName, setPName] = useState('');
  const [pBrand, setPBrand] = useState('');
  const [pCategory, setPCategory] = useState<ProductCategory>('خواربار');
  const [pUnit, setPUnit] = useState('۱ عدد');
  const [pPrice, setPPrice] = useState('');
  const [pStock, setPStock] = useState('50');
  const [pSku, setPSku] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pActive, setPActive] = useState(true);
  const [pError, setPError] = useState<string | null>(null);
  const [pSaving, setPSaving] = useState(false);
  const [pAiAutoGenerate, setPAiAutoGenerate] = useState(true);
  const [pAiGenerating, setPAiGenerating] = useState(false);
  const [pAiFeedback, setPAiFeedback] = useState<{
    ok: boolean;
    text: string;
    needsPaidKey?: boolean;
  } | null>(null);

  // Bulk Excel import modal state
  const [showBulkExcelModal, setShowBulkExcelModal] = useState(false);
  const [bulkParsing, setBulkParsing] = useState(false);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkResult, setBulkResult] = useState<ExcelParseResult | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // AI Curated Basket Studio state
  const [baskets, setBaskets] = useState<ManagerBasketShowcase[]>(curatedBaskets);
  const [bTitle, setBTitle] = useState('');
  const [bSubtitle, setBSubtitle] = useState('');
  const [bStylePreset, setBStylePreset] = useState<BasketStylePreset>('wicker-morning');
  const [bItems, setBItems] = useState<Record<string, number>>({});
  const [bGenerateMissingItems, setBGenerateMissingItems] = useState(true);
  const [bGenerating, setBGenerating] = useState(false);
  const [bSearch, setBSearch] = useState('');
  const [bFeedback, setBFeedback] = useState<{
    ok: boolean;
    text: string;
    needsPaidKey?: boolean;
  } | null>(null);
  const [singleGenBarcode, setSingleGenBarcode] = useState<string | null>(null);
  const [deletingBasketId, setDeletingBasketId] = useState<string | null>(null);

  // Promo form state
  const [showPromoModal, setShowPromoModal] = useState(false);
  const [editingPromo, setEditingPromo] = useState<DiscountCode | null>(null);
  const [prCode, setPrCode] = useState('');
  const [prType, setPrType] = useState<'percent' | 'fixed'>('percent');
  const [prValue, setPrValue] = useState('');
  const [prLabel, setPrLabel] = useState('');
  const [prMinTotal, setPrMinTotal] = useState('0');
  const [prActive, setPrActive] = useState(true);
  const [prError, setPrError] = useState<string | null>(null);

  // Role grant state
  const [rType, setRType] = useState<'staff' | 'admin'>('staff');
  const [rUid, setRUid] = useState('');
  const [rEmail, setREmail] = useState('');
  const [rName, setRName] = useState('');
  const [rError, setRError] = useState<string | null>(null);

  // Settings form state
  const [sName, setSName] = useState(storeSettings.storeName);
  const [sTerminal, setSTerminal] = useState(storeSettings.terminalId);
  const [sVatEnabled, setSVatEnabled] = useState(storeSettings.defaultVatEnabled);
  const [sVatPercent, setSVatPercent] = useState(String(storeSettings.vatPercent));
  const [sFooter, setSFooter] = useState(storeSettings.receiptFooter ?? '');
  const [sSaving, setSSaving] = useState(false);

  const notify = (text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    setSName(storeSettings.storeName);
    setSTerminal(storeSettings.terminalId);
    setSVatEnabled(storeSettings.defaultVatEnabled);
    setSVatPercent(String(storeSettings.vatPercent));
    setSFooter(storeSettings.receiptFooter ?? '');
  }, [storeSettings]);

  useEffect(() => {
    setBaskets(curatedBaskets);
  }, [curatedBaskets]);

  useEffect(() => {
    const adminOnly = initialSubTab === 'promos' || initialSubTab === 'orders' || initialSubTab === 'roles' || initialSubTab === 'audit';
    if (adminOnly && !isAdmin) {
      setSubTab('products');
    } else {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, isAdmin]);

  const loadData = useCallback(async () => {
    if (!isStaff) return;
    setLoading(true);
    try {
      const [prods, visuals] = await Promise.all([
        fetchAllProductsForStaff(),
        fetchAiStoreVisuals(),
      ]);
      setProducts(prods);
      setBaskets(visuals.baskets);
      onBasketsUpdated?.(visuals.baskets);

      if (isAdmin) {
        const [promoData, orderData, staffData, adminData, logData] = await Promise.all([
          fetchAllPromoCodes(),
          fetchAllReceiptsForAdmin(),
          fetchRolesCollection('staff'),
          fetchRolesCollection('admins'),
          fetchAuditLogs(),
        ]);
        setPromos(promoData);
        setOrders(orderData);
        setStaffList(staffData);
        setAdminsList(adminData);
        setAuditLogs(logData);
      }
    } catch (err) {
      notify('خطا در دریافت اطلاعات از دیتابیس.', 'err');
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, isStaff, onBasketsUpdated]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredProducts = useMemo(() => {
    const q = toEnglishDigits(productQuery.trim().toLowerCase());
    return products
      .filter((p) => {
        if (productCat !== 'همه' && p.category !== productCat) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          (p.sku ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'fa'));
  }, [products, productQuery, productCat]);

  const lowStockCount = useMemo(
    () => products.filter((p) => (p.stock ?? 0) <= 10).length,
    [products]
  );
  const activeProductsCount = useMemo(
    () => products.filter((p) => p.isActive !== false).length,
    [products]
  );
  const totalRevenue = useMemo(
    () => orders.filter((o) => o.status !== 'refunded').reduce((s, o) => s + o.total, 0),
    [orders]
  );

  const openNewProduct = () => {
    setEditingProduct(null);
    const body = '626' + String(Math.floor(100000000 + Math.random() * 899999999));
    setPBarcode(body + String(computeEan13CheckDigit(body)));
    setPName('');
    setPBrand('');
    setPCategory('خواربار');
    setPUnit('۱ عدد');
    setPPrice('');
    setPStock('50');
    setPSku('');
    setPDesc('');
    setPActive(true);
    setPError(null);
    setPAiAutoGenerate(true);
    setPAiGenerating(false);
    setPAiFeedback(null);
    setShowProductModal(true);
  };

  const openEditProduct = (p: Product) => {
    setEditingProduct(p);
    setPBarcode(p.barcode);
    setPName(p.name);
    setPBrand(p.brand);
    setPCategory(p.category);
    setPUnit(p.unit);
    setPPrice(String(p.price));
    setPStock(String(p.stock ?? 0));
    setPSku(p.sku ?? '');
    setPDesc(p.description ?? '');
    setPActive(p.isActive !== false);
    setPError(null);
    setPAiAutoGenerate(false);
    setPAiGenerating(false);
    setPAiFeedback(null);
    setShowProductModal(true);
  };

  const handleGenerateModalProductImage = async () => {
    const cleanBarcode = toEnglishDigits(pBarcode).trim();
    const cleanName = pName.trim();
    if (!cleanName || !cleanBarcode) {
      setPAiFeedback({
        ok: false,
        text: 'ابتدا نام کالا و بارکد را وارد کنید تا هوش مصنوعی تصویر دقیق بسازد.',
      });
      return;
    }
    if (!user) return;
    setPAiGenerating(true);
    setPAiFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await generateAiProductImage({
        idToken,
        barcode: cleanBarcode,
        name: cleanName,
        brand: pBrand.trim() || 'متفرقه',
        category: pCategory,
        unit: pUnit.trim() || '۱ عدد',
        description: pDesc.trim(),
      });
      if (res.ok) {
        setPAiFeedback({
          ok: true,
          text: `تصویر اختصاصی برای «${cleanName}» ساخته و در فروشگاه ثبت شد.`,
        });
      } else {
        setPAiFeedback({
          ok: false,
          text: res.error || 'تولید تصویر ناموفق بود.',
          needsPaidKey: res.needsPaidKey,
        });
      }
    } finally {
      setPAiGenerating(false);
    }
  };

  const openBulkExcelModal = () => {
    setBulkFileName('');
    setBulkResult(null);
    setBulkError(null);
    setBulkParsing(false);
    setBulkImporting(false);
    setShowBulkExcelModal(true);
  };

  const handleExcelFileSelect = async (file: File | null) => {
    if (!file) return;
    setBulkFileName(file.name);
    setBulkError(null);
    setBulkResult(null);
    setBulkParsing(true);
    try {
      const parsed = await parseExcelProductsFile(file);
      if (parsed.validRows.length === 0 && parsed.errors.length === 0) {
        setBulkError('هیچ ردیف کالای معتبری در فایل اکسل پیدا نشد.');
      } else {
        setBulkResult(parsed);
      }
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'خواندن فایل اکسل ناموفق بود.');
    } finally {
      setBulkParsing(false);
    }
  };

  const handleConfirmBulkImport = async () => {
    if (!bulkResult || bulkResult.validRows.length === 0) return;
    setBulkImporting(true);
    setBulkError(null);
    try {
      const payload = bulkResult.validRows.map((row) => ({
        barcode: row.barcode,
        name: row.name,
        brand: row.brand,
        category: row.category,
        unit: row.unit,
        price: row.price,
        stock: row.stock,
        sku: row.sku,
        description: row.description,
        isActive: row.isActive,
      }));
      const res = await bulkImportProductsToCloud(payload);
      setShowBulkExcelModal(false);
      notify(
        `ورود گروهی اکسل انجام شد: ${formatNumberFa(res.createdCount)} کالای جدید و ${formatNumberFa(res.updatedCount)} بروزرسانی.`
      );
      await loadData();
      onCatalogChanged();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'ثبت گروهی کالاها با خطا مواجه شد.');
    } finally {
      setBulkImporting(false);
    }
  };

  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    setPError(null);
    const cleanBarcode = toEnglishDigits(pBarcode).trim();
    const cleanName = pName.trim();
    const cleanBrand = pBrand.trim() || 'متفرقه';
    const cleanUnit = pUnit.trim() || '۱ عدد';
    const priceNum = Number(toEnglishDigits(pPrice).replace(/[^0-9]/g, ''));
    const stockNum = Number(toEnglishDigits(pStock).replace(/[^0-9]/g, ''));
    const isStaffStockOnly = Boolean(editingProduct && !isAdmin);

    if (!editingProduct && !isAdmin) {
      setPError('فقط مدیر فروشگاه مجاز به تعریف کالای جدید و تعیین قیمت است.');
      return;
    }

    setPSaving(true);
    try {
      await saveProductToCloud(
        {
          barcode: cleanBarcode,
          name: cleanName,
          brand: cleanBrand,
          category: pCategory,
          unit: cleanUnit,
          price: priceNum,
          stock: Number.isFinite(stockNum) ? stockNum : 0,
          sku: pSku.trim(),
          description: pDesc.trim(),
          isActive: pActive,
        },
        Boolean(editingProduct),
        isStaffStockOnly
      );

      let imageNote = '';
      if (!editingProduct && pAiAutoGenerate && user) {
        const currentVisual = getProductVisual(pCategory, cleanBarcode, cleanName);
        if (!currentVisual.isAiGenerated) {
          try {
            const idToken = await user.getIdToken();
            const aiRes = await generateAiProductImage({
              idToken,
              barcode: cleanBarcode,
              name: cleanName,
              brand: cleanBrand,
              category: pCategory,
              unit: cleanUnit,
              description: pDesc.trim(),
            });
            if (aiRes.ok) {
              imageNote = ' و تصویر محصول با AI ساخته شد.';
            } else if (aiRes.needsPaidKey) {
              imageNote = ' (ساخت تصویر AI نیازمند کلید دارای صورت‌حساب در Settings > Secrets است)';
            }
          } catch {
            // Do not fail database save if AI generation had a transient error
          }
        }
      }

      setShowProductModal(false);
      notify(
        isStaffStockOnly
          ? 'موجودی انبار با موفقیت بروزرسانی شد.'
          : editingProduct
            ? 'کالا با موفقیت ویرایش شد.'
            : `کالای جدید در دیتابیس ثبت شد${imageNote}`
      );
      await loadData();
      onCatalogChanged();
    } catch (err) {
      setPError(err instanceof Error ? err.message : 'ثبت کالا با خطا مواجه شد.');
    } finally {
      setPSaving(false);
    }
  };

  const selectedBasketItemsList = useMemo<ManagerBasketItem[]>(() => {
    const prodMap = new Map(products.map((p) => [p.barcode, p]));
    return Object.entries(bItems)
      .filter(([, qty]) => qty > 0)
      .map(([barcode, qty]) => {
        const p = prodMap.get(barcode);
        if (!p) return null;
        return {
          barcode: p.barcode,
          name: p.name,
          brand: p.brand,
          category: p.category,
          unit: p.unit,
          price: p.price,
          quantity: qty,
        };
      })
      .filter((x): x is ManagerBasketItem => Boolean(x));
  }, [bItems, products]);

  const selectedBasketTotal = useMemo(
    () => selectedBasketItemsList.reduce((s, it) => s + it.price * it.quantity, 0),
    [selectedBasketItemsList]
  );

  const basketCatalogFiltered = useMemo(() => {
    const q = toEnglishDigits(bSearch.trim().toLowerCase());
    return products
      .filter((p) => p.isActive !== false)
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      });
  }, [products, bSearch]);

  const productsMissingDedicatedPhoto = useMemo(
    () =>
      products.filter((p) => {
        const vis = getProductVisual(p.category, p.barcode, p.name);
        return !vis.isDedicated;
      }),
    [products]
  );

  const handleAdjustBasketItem = (barcode: string, delta: number) => {
    setBItems((prev) => {
      const nextQty = (prev[barcode] ?? 0) + delta;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[barcode];
        return copy;
      }
      return { ...prev, [barcode]: Math.min(20, nextQty) };
    });
  };

  const handleGenerateBasketShowcase = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!bTitle.trim()) {
      setBFeedback({ ok: false, text: 'عنوان سبد پیشنهادی را وارد کنید.' });
      return;
    }
    if (selectedBasketItemsList.length === 0) {
      setBFeedback({ ok: false, text: 'حداقل یک کالا را داخل سبد بچینید.' });
      return;
    }

    setBGenerating(true);
    setBFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await generateAiBasketShowcase({
        idToken,
        title: bTitle.trim(),
        subtitle: bSubtitle.trim() || undefined,
        stylePreset: bStylePreset,
        items: selectedBasketItemsList,
        generateMissingItemPhotos: bGenerateMissingItems,
      });

      if (res.ok && res.baskets) {
        setBaskets(res.baskets);
        onBasketsUpdated?.(res.baskets);
        setBTitle('');
        setBSubtitle('');
        setBItems({});
        const extraNote =
          res.generatedItemCount && res.generatedItemCount > 0
            ? ` + تصویر ${formatNumberFa(res.generatedItemCount)} کالای داخل سبد نیز تولید شد.`
            : '';
        setBFeedback({
          ok: true,
          text: `سبد شکیل با هوش مصنوعی طراحی و در فروشگاه منتشر شد.${extraNote}`,
        });
      } else {
        setBFeedback({
          ok: false,
          text: res.error || 'ساخت سبد هوشمند ناموفق بود.',
          needsPaidKey: res.needsPaidKey,
        });
      }
    } finally {
      setBGenerating(false);
    }
  };

  const handleGenerateSingleCatalogImage = async (product: Product) => {
    if (!user) return;
    setSingleGenBarcode(product.barcode);
    setBFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await generateAiProductImage({
        idToken,
        barcode: product.barcode,
        name: product.name,
        brand: product.brand,
        category: product.category,
        unit: product.unit,
        description: product.description,
      });
      if (res.ok) {
        notify(`تصویر «${product.name}» با هوش مصنوعی ساخته شد.`);
      } else {
        setBFeedback({
          ok: false,
          text: res.error || 'تولید تصویر ناموفق بود.',
          needsPaidKey: res.needsPaidKey,
        });
      }
    } finally {
      setSingleGenBarcode(null);
    }
  };

  const handleDeleteBasket = async (id: string) => {
    if (!user) return;
    setDeletingBasketId(id);
    try {
      const idToken = await user.getIdToken();
      const res = await deleteAiBasketShowcase({ idToken, id });
      if (res.ok && res.baskets) {
        setBaskets(res.baskets);
        onBasketsUpdated?.(res.baskets);
        notify('سبد پیشنهادی حذف شد.');
      } else {
        notify(res.error || 'حذف سبد ناموفق بود.', 'err');
      }
    } finally {
      setDeletingBasketId(null);
    }
  };

  const handleDeleteProduct = async (p: Product) => {
    try {
      await deleteProductFromCloud(p.barcode, p.name);
      setConfirmDeleteBarcode(null);
      notify(`کالای «${p.name}» حذف شد.`);
      await loadData();
      onCatalogChanged();
    } catch {
      notify('حذف کالا با خطا مواجه شد (فقط مدیر مجاز به حذف است).', 'err');
    }
  };

  const handleSeedCatalog = async () => {
    setLoading(true);
    try {
      const count = await seedInitialCatalogToCloud();
      notify(`${formatNumberFa(count)} کالا و کد تخفیف پیش‌فرض در دیتابیس بارگذاری شد.`);
      await loadData();
      onCatalogChanged();
    } catch {
      notify('بارگذاری اولیه با خطا مواجه شد.', 'err');
    } finally {
      setLoading(false);
    }
  };

  const handleSavePromo = async (e: FormEvent) => {
    e.preventDefault();
    setPrError(null);
    const val = Number(toEnglishDigits(prValue).replace(/[^0-9]/g, ''));
    const min = Number(toEnglishDigits(prMinTotal).replace(/[^0-9]/g, ''));
    try {
      await savePromoCodeToCloud(
        {
          code: toEnglishDigits(prCode).trim().toUpperCase(),
          type: prType,
          value: val,
          label: prLabel.trim(),
          minTotal: Number.isFinite(min) ? min : 0,
          isActive: prActive,
        },
        Boolean(editingPromo)
      );
      setShowPromoModal(false);
      notify('کد تخفیف با موفقیت ذخیره شد.');
      await loadData();
    } catch (err) {
      setPrError(err instanceof Error ? err.message : 'ذخیره کد تخفیف ناموفق بود.');
    }
  };

  const handleGrantRole = async (e: FormEvent) => {
    e.preventDefault();
    setRError(null);
    try {
      await grantRoleInCloud(rType === 'admin' ? 'admins' : 'staff', {
        uid: rUid,
        email: rEmail,
        displayName: rName || rEmail.split('@')[0],
      });
      setRUid('');
      setREmail('');
      setRName('');
      notify('سطح دسترسی با موفقیت اعطا شد.');
      await loadData();
    } catch (err) {
      setRError(err instanceof Error ? err.message : 'ثبت دسترسی ناموفق بود.');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSSaving(true);
    try {
      const next: StoreSettings = {
        storeName: sName.trim(),
        terminalId: toEnglishDigits(sTerminal).trim(),
        defaultVatEnabled: sVatEnabled,
        vatPercent: Math.max(0, Math.min(30, Number(toEnglishDigits(sVatPercent)) || 10)),
        receiptFooter: sFooter.trim(),
      };
      await saveStoreSettingsToCloud(next);
      onSettingsUpdated(next);
      notify('تنظیمات فروشگاه ذخیره شد.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ذخیره تنظیمات ناموفق بود.', 'err');
    } finally {
      setSSaving(false);
    }
  };

  const handleOpenOrder = async (receipt: Receipt) => {
    try {
      const items = await fetchReceiptItems(receipt.id);
      onInspectReceipt({ ...receipt, items });
    } catch {
      notify('بارگذاری اقلام رسید ناموفق بود.', 'err');
    }
  };

  const handleRefund = async (receiptId: string) => {
    try {
      const res = await refundReceiptInCloud(receiptId);
      setConfirmRefundId(null);
      const walletMsg =
        res.walletRefundedAmount > 0
          ? ` و ${formatToman(res.walletRefundedAmount)} به کیف پول بازگشت داده شد`
          : '';
      notify(
        `رسید ${receiptId} مرجوع شد (${formatNumberFa(res.restoredUnits)} عدد موجودی بازگشت${walletMsg}).`
      );
      await loadData();
      onCatalogChanged();
    } catch (err) {
      setConfirmRefundId(null);
      notify(err instanceof Error ? err.message : 'ثبت مرجوعی ناموفق بود.', 'err');
    }
  };

  // Security Gate: Not Signed In or Customer Role
  if (!user) {
    return (
      <div className="max-w-lg mx-auto py-10">
        <div className="store-card rounded-3xl p-7 text-center space-y-5 animate-fade-up">
          <div className="w-14 h-14 rounded-2xl bg-[#0B5D47]/10 text-[#0B5D47] flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-[#14211C]">
              پنل امن مدیریت فروشگاه
            </h2>
            <p className="text-sm text-[#5B645E] mt-2 leading-relaxed">
              برای تعریف و ویرایش کالاها، مدیریت موجودی انبار، کدهای تخفیف، مشاهده گزارش‌های فروش و کنترل دسترسی‌ها، با حساب گوگل تأییدشده وارد شوید.
            </p>
          </div>
          {authError && (
            <p className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
              {authError}
            </p>
          )}
          <button
            type="button"
            onClick={signInWithGoogle}
            className="btn-store-primary w-full min-h-[48px] px-5 rounded-xl text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>ورود امن با حساب گوگل</span>
          </button>
          <p className="text-xs text-[#7A827C]">
            تمامی عملیات مدیریتی توسط قوانین امنیتی دیتابیس و لاگ حسابرسی محافظت می‌شوند.
          </p>
        </div>
      </div>
    );
  }

  if (!isStaff) {
    return (
      <div className="max-w-lg mx-auto py-10">
        <div className="store-card rounded-3xl p-7 text-center space-y-4 animate-fade-up">
          <div className="w-14 h-14 rounded-2xl bg-[#FCF3E3] text-[#A66A14] flex items-center justify-center mx-auto">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-[#14211C]">عدم دسترسی به پنل مدیریت</h2>
          <p className="text-sm text-[#5B645E] leading-relaxed">
            شما با حساب <span className="font-mono text-[#14211C]" dir="ltr">{user.phoneNumber || user.email}</span> وارد شده‌اید، اما نقش این حساب <strong>مشتری</strong> است و اجازه تعریف یا تغییر اقلام فروشگاه را ندارد.
          </p>
          <div className="rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] p-3.5 text-xs text-right space-y-1.5">
            <p className="text-[#5B645E]">شناسه کاربری (UID) برای ارسال به مدیر فروشگاه:</p>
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
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header & Role Summary */}
      <div className="store-card rounded-3xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-[#14211C]">
            پنل مدیریت فروشگاه و امنیت دیتابیس
          </h1>
          <p className="text-xs sm:text-sm text-[#5B645E] mt-1">
            {user.email} · سطح دسترسی: {isBootstrappedAdmin ? 'مدیر ارشد' : role === 'admin' ? 'مدیر فروشگاه' : 'اپراتور / فروشنده'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD3] hover:bg-[#FAF7F2] text-xs font-semibold text-[#2E3C36] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>بروزرسانی</span>
          </button>
          {isAdmin && products.length === 0 && (
            <button
              type="button"
              onClick={handleSeedCatalog}
              disabled={loading}
              className="min-h-[40px] px-4 rounded-xl bg-[#14211C] hover:bg-[#22352E] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              <span>بارگذاری اقلام اولیه</span>
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={openBulkExcelModal}
              className="btn-store-primary min-h-[40px] px-4 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>تعریف کالا (آپلود اکسل)</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Toast */}
      {toast && (
        <div
          className={`px-4 py-3 rounded-xl text-sm font-medium border ${
            toast.type === 'ok'
              ? 'bg-[#0B5D47]/[0.07] border-[#0B5D47]/20 text-[#0B5D47]'
              : 'bg-red-50 border-red-200 text-[#B91C1C]'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="store-card rounded-2xl p-4">
          <p className="text-xs text-[#5B645E]">کل اقلام تعریف‌شده</p>
          <p className="text-2xl font-extrabold text-[#14211C] mt-1 tabular-nums">
            {formatNumberFa(products.length)}
          </p>
        </div>
        <div className="store-card rounded-2xl p-4">
          <p className="text-xs text-[#5B645E]">کالاهای فعال در اسکنر</p>
          <p className="text-2xl font-extrabold text-[#0B5D47] mt-1 tabular-nums">
            {formatNumberFa(activeProductsCount)}
          </p>
        </div>
        <div className="store-card rounded-2xl p-4">
          <p className="text-xs text-[#5B645E]">موجودی رو به اتمام (۱۰ یا کمتر)</p>
          <p className={`text-2xl font-extrabold mt-1 tabular-nums ${lowStockCount > 0 ? 'text-[#A66A14]' : 'text-[#14211C]'}`}>
            {formatNumberFa(lowStockCount)}
          </p>
        </div>
        <div className="store-card rounded-2xl p-4">
          <p className="text-xs text-[#5B645E]">{isAdmin ? 'مجموع فروش ثبت‌شده' : 'وضعیت اتصال'}</p>
          <p className="text-xl sm:text-2xl font-extrabold text-[#14211C] mt-1 tabular-nums">
            {isAdmin ? formatToman(totalRevenue) : 'دیتابیس متصل'}
          </p>
        </div>
      </div>

      {/* Sub Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 store-card rounded-2xl overflow-x-auto no-scrollbar">
        {[
          { id: 'products' as AdminSubTab, label: 'اقلام و موجودی', Icon: Package, show: true },
          { id: 'aiStudio' as AdminSubTab, label: 'استودیو سبد و تصاویر AI', Icon: Sparkles, show: true },
          { id: 'promos' as AdminSubTab, label: 'کدهای تخفیف', Icon: Tag, show: isAdmin },
          { id: 'orders' as AdminSubTab, label: 'رسیدها و فروش', Icon: ReceiptText, show: isAdmin },
          { id: 'roles' as AdminSubTab, label: 'کاربران و نقش‌ها', Icon: Users, show: isAdmin },
          { id: 'audit' as AdminSubTab, label: 'گزارش امنیتی و تنظیمات', Icon: ScrollText, show: isAdmin },
        ]
          .filter((t) => t.show)
          .map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSubTab(id);
                onSubTabChange?.(id);
              }}
              className={`min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                subTab === id
                  ? 'bg-[#0B5D47] text-white'
                  : 'text-[#5B645E] hover:bg-[#FAF7F2] hover:text-[#14211C]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
      </div>

      {/* TAB 1: Products Management */}
      {subTab === 'products' && (
        <div className="store-card rounded-3xl overflow-hidden">
          <div className="p-4 border-b border-[#E6DFD3] flex flex-col md:flex-row gap-3 md:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#5B645E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="جستجو بر اساس نام، بارکد، SKU یا برند..."
                className="w-full min-h-[40px] pr-10 pl-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
              />
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {(['همه', ...CATEGORIES] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setProductCat(cat)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    productCat === cat ? 'bg-[#14211C] text-white' : 'bg-[#FAF7F2] text-[#2E3C36]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <p className="text-sm font-bold text-[#14211C]">
                {products.length === 0
                  ? 'هنوز کالایی در دیتابیس ابری تعریف نشده است.'
                  : 'کالایی مطابق جستجو یافت نشد.'}
              </p>
              {products.length === 0 && isAdmin && (
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={openBulkExcelModal}
                    className="btn-store-primary min-h-[42px] px-4 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>آپلود فایل اکسل کالاها</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSeedCatalog}
                    className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD3] text-xs font-semibold text-[#14211C] hover:bg-[#FAF7F2] cursor-pointer"
                  >
                    بارگذاری ۱۸ کالای پیش‌فرض فروشگاه
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm min-w-[760px]">
                <thead className="bg-[#FAF7F2] border-b border-[#E6DFD3] text-xs text-[#5B645E]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">کالا</th>
                    <th className="py-3 px-4 font-semibold">بارکد</th>
                    <th className="py-3 px-4 font-semibold">دسته</th>
                    <th className="py-3 px-4 font-semibold">قیمت</th>
                    <th className="py-3 px-4 font-semibold">موجودی</th>
                    <th className="py-3 px-4 font-semibold">وضعیت</th>
                    <th className="py-3 px-4 font-semibold">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE0]">
                  {filteredProducts.map((p) => {
                    const active = p.isActive !== false;
                    const stock = p.stock ?? 0;
                    return (
                      <tr key={p.barcode} className="hover:bg-[#FAF7F2]">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <CategoryThumb
                              category={p.category}
                              barcode={p.barcode}
                              productName={p.name}
                              alt={p.name}
                              className="w-12 h-12 rounded-xl shrink-0 ring-1 ring-black/5"
                            />
                            <div className="min-w-0">
                              <p className="font-semibold text-[#14211C] truncate">{p.name}</p>
                              <p className="text-xs text-[#5B645E] mt-0.5 truncate">
                                {p.brand} · {p.unit}
                                {p.sku ? ` · ${p.sku}` : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#2E3C36]" dir="ltr" style={{ textAlign: 'right' }}>
                          {p.barcode}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#2E3C36]">{p.category}</td>
                        <td className="py-3 px-4 font-bold text-[#0B5D47] tabular-nums whitespace-nowrap">
                          {formatToman(p.price)}
                        </td>
                        <td className={`py-3 px-4 font-semibold tabular-nums ${stock <= 10 ? 'text-[#A66A14]' : 'text-[#14211C]'}`}>
                          {formatNumberFa(stock)}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          <span className={active ? 'text-[#0B5D47]' : 'text-[#B91C1C]'}>
                            {active ? 'فعال' : 'غیرفعال'}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditProduct(p)}
                              title="ویرایش کالا"
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD3] hover:border-[#0B5D47] text-[#2E3C36] flex items-center justify-center cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setBarcodePreview(p)}
                              title="نمایش بارکد"
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD3] hover:border-[#0B5D47] text-[#2E3C36] flex items-center justify-center cursor-pointer"
                            >
                              <ScanBarcode className="w-3.5 h-3.5" />
                            </button>
                            {isAdmin && (
                              confirmDeleteBarcode === p.barcode ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteProduct(p)}
                                    className="min-h-[32px] px-2 rounded-lg bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer"
                                  >
                                    حذف
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteBarcode(null)}
                                    className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD3] text-xs cursor-pointer"
                                  >
                                    لغو
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteBarcode(p.barcode)}
                                  title="حذف کالا"
                                  className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD3] hover:border-[#B91C1C] text-[#7A827C] hover:text-[#B91C1C] flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 1.5: AI Curated Basket & Product Image Studio */}
      {subTab === 'aiStudio' && (
        <div className="space-y-5">
          {bFeedback && (
            <div
              className={`p-4 rounded-2xl border text-xs sm:text-sm font-medium ${
                bFeedback.ok
                  ? 'bg-[#0B5D47]/[0.07] border-[#0B5D47]/25 text-[#0B5D47]'
                  : 'bg-red-50 border-red-200 text-[#B91C1C]'
              }`}
            >
              <p>{bFeedback.text}</p>
              {bFeedback.needsPaidKey && (
                <p className="text-xs mt-1 text-[#5B645E]">
                  برای فعال‌سازی ساخت تصویر با مدل Gemini، در منوی Settings &gt; Secrets یک کلید دارای صورت‌حساب انتخاب کنید.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Curated Basket Builder */}
            <form
              onSubmit={handleGenerateBasketShowcase}
              className="lg:col-span-7 store-card rounded-3xl p-5 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#FCF3E3] text-[#A66A14] border border-[#E7C98F]/60 flex items-center justify-center shrink-0">
                  <Wand2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-[#14211C]">
                    چیدمان سبد شکیل و تصویرسازی خودکار با هوش مصنوعی
                  </h2>
                  <p className="text-xs text-[#5B645E] mt-0.5 leading-relaxed">
                    اقلام مورد نظر را داخل سبد بچینید و سبک بصری را انتخاب کنید؛ AI تصویر تبلیغاتی یکپارچه سبد و عکس اقلام را در صفحه فروشگاه قرار می‌دهد.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                    عنوان سبد پیشنهادی *
                  </label>
                  <input
                    type="text"
                    value={bTitle}
                    onChange={(e) => setBTitle(e.target.value)}
                    placeholder="مثلاً سبد صبحانه ویژه آخر هفته"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                    زیرعنوان تبلیغاتی (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={bSubtitle}
                    onChange={(e) => setBSubtitle(e.target.value)}
                    placeholder="لبنیات تازه، نوشیدنی و خواربار منتخب روز"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
                  />
                </div>
              </div>

              {/* Visual Aesthetic Presets */}
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-2">
                  سبک عکاسی و چیدمان سبد
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {BASKET_STYLE_OPTIONS.map((opt) => {
                    const active = bStylePreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBStylePreset(opt.id)}
                        className={`p-3 rounded-2xl border text-right transition-all cursor-pointer ${
                          active
                            ? 'bg-[#0B5D47]/[0.06] border-[#0B5D47] ring-2 ring-[#0B5D47]/15'
                            : 'bg-[#FAF7F2] border-[#E6DFD3] hover:border-[#0B5D47]/50'
                        }`}
                      >
                        <p className={`text-xs font-bold ${active ? 'text-[#0B5D47]' : 'text-[#14211C]'}`}>
                          {opt.label}
                        </p>
                        <p className="text-[11px] text-[#5B645E] mt-0.5 leading-snug">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pick Products to Arrange in Basket */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#2E3C36]">
                    انتخاب و چیدن اقلام داخل سبد ({formatNumberFa(selectedBasketItemsList.length)} کالا)
                  </label>
                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-[#5B645E] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={bSearch}
                      onChange={(e) => setBSearch(e.target.value)}
                      placeholder="جستجوی کالا..."
                      className="w-full min-h-[34px] pr-8 pl-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-xs"
                    />
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto rounded-2xl border border-[#E6DFD3] bg-[#FAF7F2] divide-y divide-[#EFEAE0]">
                  {basketCatalogFiltered.length === 0 ? (
                    <p className="p-6 text-center text-xs text-[#5B645E]">
                      ابتدا در بخش اقلام، کالاهای فروشگاه را ثبت یا بارگذاری کنید.
                    </p>
                  ) : (
                    basketCatalogFiltered.map((prod) => {
                      const qty = bItems[prod.barcode] ?? 0;
                      return (
                        <div
                          key={prod.barcode}
                          className={`px-3 py-2.5 flex items-center justify-between gap-2.5 ${
                            qty > 0 ? 'bg-[#0B5D47]/[0.05]' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CategoryThumb
                              category={prod.category}
                              barcode={prod.barcode}
                              productName={prod.name}
                              alt={prod.name}
                              className="w-10 h-10 rounded-xl shrink-0 ring-1 ring-black/5"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#14211C] truncate">{prod.name}</p>
                              <p className="text-[11px] text-[#5B645E] tabular-nums truncate">
                                {prod.brand} · {formatToman(prod.price)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {qty > 0 ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleAdjustBasketItem(prod.barcode, -1)}
                                  className="w-7 h-7 rounded-lg bg-white border border-[#E6DFD3] flex items-center justify-center cursor-pointer hover:border-[#0B5D47]"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-6 text-center text-xs font-extrabold text-[#0B5D47] tabular-nums">
                                  {formatNumberFa(qty)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleAdjustBasketItem(prod.barcode, 1)}
                                  className="w-7 h-7 rounded-lg bg-[#0B5D47] text-white flex items-center justify-center cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleAdjustBasketItem(prod.barcode, 1)}
                                className="min-h-[30px] px-2.5 rounded-lg bg-white border border-[#E6DFD3] hover:border-[#0B5D47] text-xs font-semibold text-[#14211C] flex items-center gap-1 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>افزودن</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] px-3.5 py-2.5 text-xs text-[#2E3C36]">
                <span>ساخت خودکار تصویر تکی برای اقلامِ سبد که هنوز عکس اختصاصی ندارند</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={bGenerateMissingItems}
                  onClick={() => setBGenerateMissingItems((v) => !v)}
                  className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                    bGenerateMissingItems ? 'bg-[#0B5D47]' : 'bg-[#D6CEC0]'
                  }`}
                >
                  <span
                    className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${
                      bGenerateMissingItems ? 'left-1' : 'left-5'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[#5B645E] tabular-nums">
                  مجموع قیمت سبد:{' '}
                  <span className="font-extrabold text-[#0B5D47]">
                    {formatToman(selectedBasketTotal)}
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={bGenerating || selectedBasketItemsList.length === 0}
                  className="btn-store-primary min-h-[44px] px-5 rounded-xl text-white text-xs sm:text-sm font-bold flex items-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  {bGenerating ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>
                    {bGenerating
                      ? 'در حال عکاسی و چیدمان شکیل با AI...'
                      : 'طراحی و انتشار سبد شکیل با AI'}
                  </span>
                </button>
              </div>
            </form>

            {/* Right Column: Published AI Baskets & Missing Product Photos */}
            <div className="lg:col-span-5 space-y-5">
              <div className="store-card rounded-3xl p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-[#14211C] flex items-center gap-2">
                    <ShoppingBag className="w-4 h-4 text-[#0B5D47]" />
                    <span>سبدهای منتشرشده ({formatNumberFa(baskets.length)})</span>
                  </h3>
                </div>

                {baskets.length === 0 ? (
                  <p className="text-xs text-[#5B645E] py-6 text-center leading-relaxed">
                    هنوز سبدی طراحی نشده است. پس از چیدمان در فرم کناری، تصویر سبد برای همه مشتریان نمایش داده می‌شود.
                  </p>
                ) : (
                  <div className="space-y-3 max-h-[420px] overflow-y-auto">
                    {baskets.map((basket) => (
                      <div
                        key={basket.id}
                        className="rounded-2xl border border-[#E6DFD3] bg-[#FAF7F2] overflow-hidden"
                      >
                        <div className="relative aspect-[16/9] w-full bg-[#0E221B]">
                          <img
                            src={basket.heroImageUrl}
                            alt={basket.title}
                            className="w-full h-full object-cover"
                          />
                          <button
                            type="button"
                            disabled={deletingBasketId === basket.id}
                            onClick={() => void handleDeleteBasket(basket.id)}
                            title="حذف سبد"
                            className="absolute top-2 left-2 min-h-[30px] px-2.5 rounded-lg bg-[#0B1C16]/80 hover:bg-[#B91C1C] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            {deletingBasketId === basket.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            <span>حذف</span>
                          </button>
                        </div>
                        <div className="p-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#14211C] truncate">{basket.title}</p>
                            <span className="text-xs font-extrabold text-[#0B5D47] tabular-nums shrink-0">
                              {formatToman(basket.totalPrice)}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#5B645E] mt-1">
                            {basket.items.map((it) => `${it.name} (${formatNumberFa(it.quantity)})`).join(' · ')}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Quick Catalog Photo Upgrades */}
              <div className="store-card rounded-3xl p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-extrabold text-[#14211C] flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-[#A66A14]" />
                    <span>تولید تصویر اختصاصی بر اساس نام کالا</span>
                  </h3>
                  <p className="text-xs text-[#5B645E] mt-0.5">
                    کالاهایی که هنوز عکس اختصاصی ندارند را با یک کلیک تصویرسازی کنید.
                  </p>
                </div>

                {productsMissingDedicatedPhoto.length === 0 ? (
                  <p className="text-xs text-[#0B5D47] font-medium py-3">
                    همه کالاهای فعلی فروشگاه دارای تصویر اختصاصی هستند.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EFEAE0] max-h-60 overflow-y-auto">
                    {productsMissingDedicatedPhoto.map((prod) => {
                      const busy = singleGenBarcode === prod.barcode;
                      return (
                        <div
                          key={prod.barcode}
                          className="py-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#14211C] truncate">{prod.name}</p>
                            <p className="text-[11px] text-[#5B645E] truncate">
                              {prod.category} · {prod.brand}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(singleGenBarcode)}
                            onClick={() => void handleGenerateSingleCatalogImage(prod)}
                            className="min-h-[32px] px-3 rounded-lg bg-[#0B5D47]/10 hover:bg-[#0B5D47] text-[#0B5D47] hover:text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-50"
                          >
                            {busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" />
                            )}
                            <span>{busy ? 'در حال ساخت...' : 'ساخت تصویر AI'}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Promo Codes */}
      {subTab === 'promos' && isAdmin && (
        <div className="store-card rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#14211C]">مدیریت کدهای تخفیف</h2>
              <p className="text-xs text-[#5B645E] mt-0.5">
                کدها فقط توسط مدیر تعریف و لیست می‌شوند و مشتریان تنها امکان استعلام کد فعال را دارند.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingPromo(null);
                setPrCode('');
                setPrType('percent');
                setPrValue('10');
                setPrLabel('');
                setPrMinTotal('100000');
                setPrActive(true);
                setPrError(null);
                setShowPromoModal(true);
              }}
              className="btn-store-primary min-h-[40px] px-4 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>کد جدید</span>
            </button>
          </div>

          {promos.length === 0 ? (
            <p className="text-sm text-[#5B645E] py-8 text-center">کد تخفیفی در دیتابیس ثبت نشده است.</p>
          ) : (
            <div className="divide-y divide-[#E6DFD3]">
              {promos.map((pr) => (
                <div key={pr.code} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-bold text-sm text-[#14211C]">{pr.code}</span>
                      <span className={`text-xs font-semibold ${pr.isActive !== false ? 'text-[#0B5D47]' : 'text-[#B91C1C]'}`}>
                        {pr.isActive !== false ? 'فعال' : 'غیرفعال'}
                      </span>
                    </div>
                    <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums">
                      {pr.label} · {pr.type === 'percent' ? `${formatNumberFa(pr.value)}٪` : formatToman(pr.value)} · حداقل خرید {formatToman(pr.minTotal)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPromo(pr);
                        setPrCode(pr.code);
                        setPrType(pr.type);
                        setPrValue(String(pr.value));
                        setPrLabel(pr.label);
                        setPrMinTotal(String(pr.minTotal));
                        setPrActive(pr.isActive !== false);
                        setPrError(null);
                        setShowPromoModal(true);
                      }}
                      className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD3] text-xs font-semibold cursor-pointer"
                    >
                      ویرایش
                    </button>
                    {confirmDeletePromo === pr.code ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await deletePromoCodeFromCloud(pr.code);
                          setConfirmDeletePromo(null);
                          notify('کد تخفیف حذف شد.');
                          await loadData();
                        }}
                        className="min-h-[34px] px-3 rounded-lg bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer"
                      >
                        تأیید حذف
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePromo(pr.code)}
                        className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD3] text-xs text-[#B91C1C] cursor-pointer"
                      >
                        حذف
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Store Orders / Receipts */}
      {subTab === 'orders' && isAdmin && (
        <div className="store-card rounded-3xl overflow-hidden">
          <div className="p-5 border-b border-[#E6DFD3]">
            <h2 className="text-base font-bold text-[#14211C]">گزارش فروش و رسیدهای ابری</h2>
            <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums">
              {formatNumberFa(orders.length)} رسید ثبت‌شده در دیتابیس · جمع فروش خالص: {formatToman(totalRevenue)}
            </p>
          </div>
          {orders.length === 0 ? (
            <p className="p-10 text-center text-sm text-[#5B645E]">هنوز سفارشی توسط کاربران واردشده ثبت نشده است.</p>
          ) : (
            <div className="divide-y divide-[#E6DFD3]">
              {orders.map((ord) => (
                <div key={ord.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-sm text-[#14211C]" dir="ltr">
                        {formatReceiptNumber(ord)}
                      </span>
                      <span className={`text-xs font-semibold ${ord.status === 'refunded' ? 'text-[#B91C1C]' : 'text-[#0B5D47]'}`}>
                        {ord.status === 'refunded' ? 'مرجوع‌شده' : 'پرداخت موفق'}
                      </span>
                    </div>
                    <p className="text-xs text-[#5B645E] mt-1 tabular-nums">
                      {formatDateTimeFa(ord.createdAt)} · {ord.ownerPhone || ord.ownerEmail || 'خریدار'} · {ord.paymentLabel}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-extrabold text-[#0B5D47] tabular-nums">{formatToman(ord.total)}</span>
                    <button
                      type="button"
                      onClick={() => handleOpenOrder(ord)}
                      className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD3] text-xs font-semibold hover:bg-[#FAF7F2] cursor-pointer"
                    >
                      مشاهده رسید
                    </button>
                    {ord.status !== 'refunded' && (
                      confirmRefundId === ord.id ? (
                        <button
                          type="button"
                          onClick={() => handleRefund(ord.id)}
                          className="min-h-[36px] px-3 rounded-lg bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer"
                        >
                          تأیید مرجوعی
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRefundId(ord.id)}
                          className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD3] text-xs text-[#A66A14] hover:bg-[#FCF3E3] flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>مرجوعی</span>
                        </button>
                      )
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: RBAC Roles Management */}
      {subTab === 'roles' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 store-card rounded-3xl p-5">
            <h2 className="text-base font-bold text-[#14211C]">اعطای سطح دسترسی</h2>
            <p className="text-xs text-[#5B645E] mt-1 leading-relaxed">
              فروشندگان (Staff) فقط می‌توانند موجودی انبار کالاها را تغییر دهند. مدیران (Admin) علاوه بر آن، اجازه تعریف یا حذف کالا، تغییر قیمت، ورود گروهی اکسل، کد تخفیف، مرجوعی و مشاهده لاگ امنیتی دارند.
            </p>
            <form onSubmit={handleGrantRole} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">نقش کاربری</label>
                <select
                  value={rType}
                  onChange={(e) => setRType(e.target.value as 'staff' | 'admin')}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm"
                >
                  <option value="staff">فروشنده / اپراتور (Staff)</option>
                  {isBootstrappedAdmin && <option value="admin">مدیر فروشگاه (Admin)</option>}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">شناسه کاربری (Firebase UID)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={rUid}
                  onChange={(e) => setRUid(e.target.value)}
                  placeholder="مثال: x8K29s..."
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">ایمیل کاربر</label>
                <input
                  type="email"
                  dir="ltr"
                  value={rEmail}
                  onChange={(e) => setREmail(e.target.value)}
                  placeholder="staff@example.com"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">نام نمایشی</label>
                <input
                  type="text"
                  value={rName}
                  onChange={(e) => setRName(e.target.value)}
                  placeholder="مثلاً علی رضایی"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm"
                />
              </div>
              {rError && <p className="text-xs text-[#B91C1C]">{rError}</p>}
              <button
                type="submit"
                className="btn-store-primary w-full min-h-[44px] rounded-xl text-white text-sm font-semibold cursor-pointer"
              >
                ثبت دسترسی
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <div className="store-card rounded-3xl p-5">
              <h3 className="text-sm font-bold text-[#14211C] mb-3">مدیران فروشگاه (Admin)</h3>
              <div className="divide-y divide-[#EFEAE0] text-sm">
                <div className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#14211C]">مدیر ارشد سیستم</p>
                    <p className="text-xs font-mono text-[#5B645E]">{BOOTSTRAPPED_ADMIN_EMAIL}</p>
                  </div>
                  <span className="text-xs font-semibold text-[#0B5D47]">ثابت</span>
                </div>
                {adminsList.map((a) => (
                  <div key={a.uid} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#14211C]">{a.displayName}</p>
                      <p className="text-xs font-mono text-[#5B645E]">{a.email}</p>
                    </div>
                    {isBootstrappedAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          await revokeRoleInCloud('admins', a.uid, a.email);
                          notify('دسترسی مدیر لغو شد.');
                          await loadData();
                        }}
                        className="text-xs text-[#B91C1C] font-semibold cursor-pointer"
                      >
                        لغو دسترسی
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="store-card rounded-3xl p-5">
              <h3 className="text-sm font-bold text-[#14211C] mb-3">فروشندگان / اپراتورها (Staff)</h3>
              {staffList.length === 0 ? (
                <p className="text-xs text-[#5B645E]">هنوز اپراتوری اضافه نشده است.</p>
              ) : (
                <div className="divide-y divide-[#EFEAE0] text-sm">
                  {staffList.map((s) => (
                    <div key={s.uid} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#14211C]">{s.displayName}</p>
                        <p className="text-xs font-mono text-[#5B645E]">{s.email} · {s.uid}</p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await revokeRoleInCloud('staff', s.uid, s.email);
                          notify('دسترسی فروشنده لغو شد.');
                          await loadData();
                        }}
                        className="text-xs text-[#B91C1C] font-semibold cursor-pointer"
                      >
                        لغو دسترسی
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: Audit Logs & Store Settings */}
      {subTab === 'audit' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 store-card rounded-3xl p-5">
            <h2 className="text-base font-bold text-[#14211C]">تنظیمات پایانه و فروشگاه</h2>
            <form onSubmit={handleSaveSettings} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">نام فروشگاه</label>
                <input
                  type="text"
                  value={sName}
                  onChange={(e) => setSName(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">شناسه پایانه</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={sTerminal}
                    onChange={(e) => setSTerminal(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm font-mono text-center"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">درصد مالیات</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={sVatPercent}
                    onChange={(e) => setSVatPercent(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm text-center tabular-nums"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between text-xs text-[#2E3C36] pt-1">
                <span>فعال بودن پیش‌فرض مالیات بر ارزش افزوده</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sVatEnabled}
                  onClick={() => setSVatEnabled((v) => !v)}
                  className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer ${sVatEnabled ? 'bg-[#0B5D47]' : 'bg-[#D6CEC0]'}`}
                >
                  <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${sVatEnabled ? 'left-1' : 'left-5'}`} />
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">متن پایین رسید دیجیتال</label>
                <input
                  type="text"
                  value={sFooter}
                  onChange={(e) => setSFooter(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={sSaving}
                className="btn-store-primary w-full min-h-[44px] rounded-xl disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
              >
                {sSaving ? 'در حال ذخیره...' : 'ذخیره تنظیمات'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 store-card rounded-3xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-bold text-[#14211C]">لاگ حسابرسی و امنیت (غیرقابل تغییر)</h2>
              <span className="text-xs text-[#5B645E] tabular-nums">{formatNumberFa(auditLogs.length)} رویداد</span>
            </div>
            {auditLogs.length === 0 ? (
              <p className="text-sm text-[#5B645E] py-8 text-center">هنوز رویداد امنیتی ثبت نشده است.</p>
            ) : (
              <div className="divide-y divide-[#EFEAE0] max-h-[460px] overflow-y-auto">
                {auditLogs.map((log) => (
                  <div key={log.id} className="py-3 text-xs space-y-1">
                    <p className="font-semibold text-[#14211C]">{log.summary}</p>
                    <p className="text-[#5B645E]">
                      {log.actorEmail} · {formatDateTimeFa(log.createdAtIso ?? new Date().toISOString())}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 bg-[#0B1C16]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true">
          <div className="bg-[#FAF7F2] w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-y-auto border border-[#E6DFD3] shadow-2xl animate-pop-in">
            <div className="px-5 py-4 border-b border-[#E6DFD3] flex items-center justify-between">
              <h3 className="text-base font-bold text-[#14211C]">
                {editingProduct
                  ? isAdmin
                    ? 'ویرایش مشخصات کالا'
                    : 'بروزرسانی موجودی انبار (اپراتور)'
                  : 'تعریف کالای جدید در دیتابیس'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#FAF7F2] flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="p-5 space-y-3.5">
              {editingProduct && !isAdmin && (
                <div className="rounded-xl bg-[#FCF3E3] border border-[#E7C98F] px-3.5 py-2.5 text-xs text-[#7D4E0B]">
                  اپراتور (Staff) فقط مجاز به تغییر موجودی انبار است؛ تغییر قیمت و مشخصات کالا تنها با دسترسی مدیر انجام می‌شود.
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#2E3C36]">بارکد (یکتا) *</label>
                  {!editingProduct && (
                    <button
                      type="button"
                      onClick={() => {
                        const body = '626' + String(Math.floor(100000000 + Math.random() * 899999999));
                        setPBarcode(body + String(computeEan13CheckDigit(body)));
                      }}
                      className="text-xs font-semibold text-[#0B5D47] cursor-pointer hover:underline"
                    >
                      تولید بارکد EAN-13
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  dir="ltr"
                  disabled={Boolean(editingProduct)}
                  value={pBarcode}
                  onChange={(e) => setPBarcode(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 text-sm font-mono text-center"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">نام کالا *</label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="مثلاً شیر کم‌چرب استریل"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">برند *</label>
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={pBrand}
                    onChange={(e) => setPBrand(e.target.value)}
                    placeholder="مثلاً کاله"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">دسته‌بندی *</label>
                  <select
                    disabled={!isAdmin}
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value as ProductCategory)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 text-sm"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                    قیمت (تومان) {isAdmin ? '*' : '(فقط مدیر)'}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    disabled={!isAdmin}
                    value={pPrice}
                    onChange={(e) => setPPrice(e.target.value)}
                    placeholder="45000"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">موجودی انبار *</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={pStock}
                    onChange={(e) => setPStock(e.target.value)}
                    placeholder="50"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#0B5D47]/50 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">واحد / وزن *</label>
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={pUnit}
                    onChange={(e) => setPUnit(e.target.value)}
                    placeholder="۱ لیتر"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">کد انبار / SKU (اختیاری)</label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={!isAdmin}
                  value={pSku}
                  onChange={(e) => setPSku(e.target.value)}
                  placeholder="SKU-1042"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">توضیحات کالا (اختیاری)</label>
                <textarea
                  rows={2}
                  disabled={!isAdmin}
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  placeholder="توضیحات تکمیلی برای اپراتور..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] disabled:opacity-60 text-sm"
                />
              </div>

              {isAdmin && (
                <>
                  <div className="rounded-2xl border border-[#E6DFD3] bg-white p-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <CategoryThumb
                        category={pCategory}
                        barcode={toEnglishDigits(pBarcode).trim()}
                        productName={pName.trim()}
                        alt={pName || 'پیش‌نمایش کالا'}
                        className="w-16 h-16 rounded-xl shrink-0 ring-1 ring-black/5"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#14211C] truncate">
                          {pName.trim() || 'پیش‌نمایش تصویر کالا'}
                        </p>
                        <p className="text-[11px] text-[#5B645E] mt-0.5 leading-snug">
                          {getProductVisual(pCategory, toEnglishDigits(pBarcode).trim(), pName.trim()).isAiGenerated
                            ? 'تصویر اختصاصی ساخته‌شده با هوش مصنوعی'
                            : 'هوش مصنوعی بر اساس نام کالا تصویر واقعی و استودیویی می‌سازد.'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={pAiGenerating || !pName.trim()}
                      onClick={() => void handleGenerateModalProductImage()}
                      className="min-h-[38px] px-3 rounded-xl bg-[#0B5D47]/10 hover:bg-[#0B5D47] text-[#0B5D47] hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-50"
                    >
                      {pAiGenerating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{pAiGenerating ? 'در حال ساخت...' : 'ساخت تصویر با AI'}</span>
                    </button>
                  </div>

                  {pAiFeedback && (
                    <div
                      className={`text-xs rounded-xl px-3 py-2 border ${
                        pAiFeedback.ok
                          ? 'bg-[#0B5D47]/[0.07] border-[#0B5D47]/20 text-[#0B5D47]'
                          : 'bg-red-50 border-red-200 text-[#B91C1C]'
                      }`}
                    >
                      <p>{pAiFeedback.text}</p>
                      {pAiFeedback.needsPaidKey && (
                        <p className="text-[11px] mt-1 text-[#5B645E]">
                          در منوی Settings &gt; Secrets یک کلید API دارای صورت‌حساب انتخاب کنید.
                        </p>
                      )}
                    </div>
                  )}

                  {!editingProduct && (
                    <div className="flex items-center justify-between text-xs text-[#2E3C36] pt-1">
                      <span className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#0B5D47]" />
                        تولید خودکار تصویر متناسب با نام کالا هنگام ثبت نهایی
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={pAiAutoGenerate}
                        onClick={() => setPAiAutoGenerate((v) => !v)}
                        className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer ${pAiAutoGenerate ? 'bg-[#0B5D47]' : 'bg-[#D6CEC0]'}`}
                      >
                        <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${pAiAutoGenerate ? 'left-1' : 'left-5'}`} />
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs text-[#2E3C36] pt-1">
                    <span>فعال و قابل اسکن توسط مشتریان در فروشگاه</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pActive}
                      onClick={() => setPActive((v) => !v)}
                      className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer ${pActive ? 'bg-[#0B5D47]' : 'bg-[#D6CEC0]'}`}
                    >
                      <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${pActive ? 'left-1' : 'left-5'}`} />
                    </button>
                  </div>
                </>
              )}

              {pError && (
                <p className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3 py-2">{pError}</p>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={pSaving}
                  className="btn-store-primary flex-1 min-h-[46px] rounded-xl disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {pSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {pSaving
                      ? !editingProduct && pAiAutoGenerate
                        ? 'در حال ثبت و ساخت تصویر...'
                        : 'در حال ذخیره...'
                      : editingProduct && !isAdmin
                        ? 'بروزرسانی موجودی انبار'
                        : editingProduct
                          ? 'ذخیره تغییرات'
                          : 'ثبت کالا در دیتابیس'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowProductModal(false)}
                  className="min-h-[46px] px-4 rounded-xl border border-[#E6DFD3] text-sm text-[#2E3C36] cursor-pointer"
                >
                  انصراف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Excel Products Import Modal (Admin Only) */}
      {showBulkExcelModal && isAdmin && (
        <div className="fixed inset-0 z-50 bg-[#0B1C16]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true">
          <div className="bg-[#FAF7F2] w-full sm:max-w-3xl rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-y-auto border border-[#E6DFD3] shadow-2xl animate-pop-in">
            <div className="px-5 py-4 border-b border-[#E6DFD3] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#0B5D47]/10 text-[#0B5D47] flex items-center justify-center">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#14211C]">
                    ورود گروهی کالاها از فایل اکسل (Excel / CSV)
                  </h3>
                  <p className="text-xs text-[#5B645E]">
                    تمامی اجناس فایل اکسل به‌صورت یکجا در دیتابیس ثبت یا بروزرسانی می‌شوند.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkExcelModal(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[#5B645E]">
                  تمام اقلام فایل اکسل به صورت یکجا به فروشگاه اضافه یا بروزرسانی می‌شوند.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowBulkExcelModal(false);
                    openNewProduct();
                  }}
                  className="text-xs font-semibold text-[#0B5D47] hover:underline shrink-0 cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>ثبت تکی یک کالا</span>
                </button>
              </div>

              <div className="rounded-2xl bg-white border border-[#E6DFD3] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 text-xs text-[#5B645E]">
                  <p className="font-bold text-[#14211C]">ستون‌های پشتیبانی‌شده در فایل اکسل:</p>
                  <p>
                    <span className="font-semibold text-[#2E3C36]">نام کالا</span> و{' '}
                    <span className="font-semibold text-[#2E3C36]">قیمت</span> الزامی هستند. ستون‌های{' '}
                    <span className="font-mono">بارکد، برند، دسته، واحد، موجودی، SKU، توضیحات، فعال</span> اختیاری‌اند (اگر بارکد خالی باشد، بارکد EAN-13 خودکار ساخته می‌شود).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={downloadExcelProductTemplate}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#0B5D47]/35 text-[#0B5D47] hover:bg-[#0B5D47]/[0.06] text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>دانلود فایل نمونه (.xlsx)</span>
                </button>
              </div>

              <label className="block rounded-2xl border-2 border-dashed border-[#C7BFB1] hover:border-[#0B5D47] bg-white p-6 text-center cursor-pointer transition-colors">
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    void handleExcelFileSelect(file);
                    e.currentTarget.value = '';
                  }}
                />
                <div className="flex flex-col items-center gap-2">
                  <div className="w-11 h-11 rounded-2xl bg-[#0B5D47]/10 text-[#0B5D47] flex items-center justify-center">
                    {bulkParsing ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Upload className="w-5 h-5" />
                    )}
                  </div>
                  <p className="text-sm font-bold text-[#14211C]">
                    {bulkFileName || 'فایل اکسل (.xlsx، .xls یا .csv) را انتخاب کنید'}
                  </p>
                  <p className="text-xs text-[#5B645E]">
                    حداکثر ۱۰۰۰ کالا در هر بار بارگذاری
                  </p>
                </div>
              </label>

              {bulkError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]">
                  {bulkError}
                </div>
              )}

              {bulkResult && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                    <span className="text-[#0B5D47]">
                      {formatNumberFa(bulkResult.validRows.length)} ردیف معتبر آماده ثبت
                    </span>
                    {bulkResult.errors.length > 0 && (
                      <span className="text-[#B91C1C]">
                        · {formatNumberFa(bulkResult.errors.length)} ردیف دارای خطا
                      </span>
                    )}
                  </div>

                  {bulkResult.errors.length > 0 && (
                    <div className="rounded-2xl bg-red-50 border border-red-200 p-3 max-h-32 overflow-y-auto space-y-1 text-xs text-[#B91C1C]">
                      {bulkResult.errors.map((err, i) => (
                        <p key={`${err.rowNumber}-${i}`}>{err.message}</p>
                      ))}
                    </div>
                  )}

                  {bulkResult.validRows.length > 0 && (
                    <div className="rounded-2xl border border-[#E6DFD3] bg-white overflow-x-auto max-h-64 overflow-y-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-[#FAF7F2] border-b border-[#E6DFD3] text-[#5B645E] sticky top-0">
                          <tr>
                            <th className="py-2.5 px-3">بارکد</th>
                            <th className="py-2.5 px-3">نام کالا</th>
                            <th className="py-2.5 px-3">برند</th>
                            <th className="py-2.5 px-3">دسته</th>
                            <th className="py-2.5 px-3">قیمت</th>
                            <th className="py-2.5 px-3">موجودی</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE0]">
                          {bulkResult.validRows.slice(0, 50).map((row) => (
                            <tr key={row.barcode}>
                              <td className="py-2 px-3 font-mono" dir="ltr" style={{ textAlign: 'right' }}>
                                {row.barcode}
                              </td>
                              <td className="py-2 px-3 font-semibold text-[#14211C]">{row.name}</td>
                              <td className="py-2 px-3 text-[#5B645E]">{row.brand}</td>
                              <td className="py-2 px-3 text-[#5B645E]">{row.category}</td>
                              <td className="py-2 px-3 font-bold text-[#0B5D47] tabular-nums">
                                {formatToman(row.price)}
                              </td>
                              <td className="py-2 px-3 tabular-nums">{formatNumberFa(row.stock)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {bulkResult.validRows.length > 50 && (
                        <p className="p-2.5 text-center text-[11px] text-[#5B645E] border-t border-[#EFEAE0]">
                          نمایش ۵۰ ردیف اول از {formatNumberFa(bulkResult.validRows.length)} ردیف معتبر
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={bulkImporting || !bulkResult || bulkResult.validRows.length === 0}
                  onClick={() => void handleConfirmBulkImport()}
                  className="btn-store-primary flex-1 min-h-[46px] rounded-xl disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {bulkImporting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {bulkImporting
                      ? 'در حال ثبت گروهی کالاها...'
                      : bulkResult && bulkResult.validRows.length > 0
                        ? `ثبت یکجای ${formatNumberFa(bulkResult.validRows.length)} کالا در دیتابیس`
                        : 'ابتدا فایل اکسل معتبر انتخاب کنید'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkExcelModal(false)}
                  className="min-h-[46px] px-4 rounded-xl border border-[#E6DFD3] text-sm text-[#2E3C36] cursor-pointer"
                >
                  بستن
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Promo Modal */}
      {showPromoModal && (
        <div className="fixed inset-0 z-50 bg-[#0B1C16]/60 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-[#FAF7F2] w-full max-w-md rounded-3xl border border-[#E6DFD3] overflow-hidden shadow-2xl animate-pop-in">
            <div className="px-5 py-4 border-b border-[#E6DFD3] flex items-center justify-between">
              <h3 className="text-base font-bold text-[#14211C]">
                {editingPromo ? 'ویرایش کد تخفیف' : 'تعریف کد تخفیف جدید'}
              </h3>
              <button
                type="button"
                onClick={() => setShowPromoModal(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-[#FAF7F2] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePromo} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">کد تخفیف (حروف بزرگ انگلیسی)</label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={Boolean(editingPromo)}
                  value={prCode}
                  onChange={(e) => setPrCode(e.target.value.toUpperCase())}
                  placeholder="SPRING15"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm font-mono text-center disabled:opacity-60"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">نوع تخفیف</label>
                  <select
                    value={prType}
                    onChange={(e) => setPrType(e.target.value as 'percent' | 'fixed')}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm"
                  >
                    <option value="percent">درصدی (٪)</option>
                    <option value="fixed">مبلغ ثابت (تومان)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">مقدار</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={prValue}
                    onChange={(e) => setPrValue(e.target.value)}
                    placeholder={prType === 'percent' ? '15' : '50000'}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">عنوان نمایشی</label>
                <input
                  type="text"
                  value={prLabel}
                  onChange={(e) => setPrLabel(e.target.value)}
                  placeholder="تخفیف جشنواره بهاره"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">حداقل مبلغ سبد خرید (تومان)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={prMinTotal}
                  onChange={(e) => setPrMinTotal(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] text-sm tabular-nums"
                />
              </div>
              <div className="flex items-center justify-between text-xs text-[#2E3C36]">
                <span>وضعیت فعال</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prActive}
                  onClick={() => setPrActive((v) => !v)}
                  className={`relative w-10 h-6 rounded-full cursor-pointer ${prActive ? 'bg-[#0B5D47]' : 'bg-[#D6CEC0]'}`}
                >
                  <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${prActive ? 'left-1' : 'left-5'}`} />
                </button>
              </div>
              {prError && <p className="text-xs text-[#B91C1C]">{prError}</p>}
              <button
                type="submit"
                className="btn-store-primary w-full min-h-[44px] rounded-xl text-white text-sm font-bold cursor-pointer"
              >
                ذخیره کد تخفیف
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Barcode Preview Modal */}
      {barcodePreview && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1C16]/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setBarcodePreview(null)}
        >
          <div
            className="bg-[#FAF7F2] w-full max-w-sm rounded-3xl border border-[#E6DFD3] p-6 text-center space-y-4 shadow-2xl animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#14211C]">{barcodePreview.name}</h3>
            <div className="py-4 px-3 rounded-xl border border-[#E6DFD3] flex items-center justify-center">
              <BarcodeSvg code={barcodePreview.barcode} height={84} showLabel={true} />
            </div>
            <p className="text-xs text-[#5B645E] tabular-nums">
              {formatToman(barcodePreview.price)} · موجودی: {formatNumberFa(barcodePreview.stock ?? 0)}
            </p>
            <button
              type="button"
              onClick={() => setBarcodePreview(null)}
              className="w-full min-h-[42px] rounded-xl bg-[#14211C] text-white text-sm font-semibold cursor-pointer"
            >
              بستن
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
