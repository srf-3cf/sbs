import { useState, useMemo, type FormEvent } from 'react';
import {
  Search,
  Plus,
  ScanBarcode,
  X,
  Trash2,
  Sparkles,
  Loader2,
} from 'lucide-react';
import type { Product, ProductCategory } from '../types/store';
import { CATEGORIES } from '../data/products';
import { formatToman, toEnglishDigits } from '../utils/format';
import BarcodeSvg, { computeEan13CheckDigit } from './BarcodeSvg';
import CategoryThumb from './CategoryThumb';

interface CatalogPanelProps {
  products: Product[];
  onAddToCart: (barcode: string) => void;
  onAddProduct: (product: Product, autoAiImage?: boolean) => void | Promise<void>;
  onDeleteCustomProduct: (barcode: string) => void;
  canManage?: boolean;
}

export default function CatalogPanel({
  products,
  onAddToCart,
  onAddProduct,
  onDeleteCustomProduct,
  canManage = false,
}: CatalogPanelProps) {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'همه' | ProductCategory>('همه');
  const [barcodePreview, setBarcodePreview] = useState<Product | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Add product form state
  const [newName, setNewName] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [newUnit, setNewUnit] = useState('۱ عدد');
  const [newPrice, setNewPrice] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [newCategory, setNewCategory] = useState<ProductCategory>('خواربار');
  const [autoAiImage, setAutoAiImage] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'همه' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.barcode.includes(toEnglishDigits(q))
      );
    });
  }, [products, query, selectedCategory]);

  const handleGenerateRandomEan = () => {
    const body = '626' + String(Math.floor(100000000 + Math.random() * 899999999));
    const check = computeEan13CheckDigit(body);
    setNewBarcode(body + String(check));
  };

  const handleCreateProduct = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = newName.trim();
    const cleanedBarcode = toEnglishDigits(newBarcode).trim();
    const numericPrice = Number(toEnglishDigits(newPrice).replace(/[^0-9]/g, ''));

    if (!trimmedName) {
      setFormError('نام کالا الزامی است.');
      return;
    }
    if (!cleanedBarcode || cleanedBarcode.length < 4) {
      setFormError('یک بارکد معتبر (حداقل ۴ کاراکتر) وارد کنید یا دکمه تولید بارکد را بزنید.');
      return;
    }
    if (products.some((p) => p.barcode === cleanedBarcode)) {
      setFormError('کالایی با این بارکد از قبل موجود است.');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      setFormError('قیمت کالا باید بزرگ‌تر از صفر باشد.');
      return;
    }

    setIsSaving(true);
    try {
      await onAddProduct(
        {
          barcode: cleanedBarcode,
          name: trimmedName,
          brand: newBrand.trim() || 'متفرقه',
          unit: newUnit.trim() || '۱ عدد',
          category: newCategory,
          price: numericPrice,
          isCustom: true,
        },
        autoAiImage
      );
      setNewName('');
      setNewBrand('');
      setNewUnit('۱ عدد');
      setNewPrice('');
      setNewBarcode('');
      setShowAddForm(false);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 animate-fade-up">
      {/* Toolbar */}
      <div className="store-card rounded-3xl p-4 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-[#14211C]">
              کاتالوگ کالاها و بارکدها
            </h2>
            <p className="text-xs sm:text-sm text-[#5B645E] mt-0.5">
              بارکد هر کالا را می‌توانید نمایش دهید و با دوربین گوشی خود اسکن کنید.
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setShowAddForm(true);
                if (!newBarcode) handleGenerateRandomEan();
              }}
              className="btn-store-primary min-h-[42px] px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>افزودن کالای جدید</span>
            </button>
          )}
        </div>

        <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#5B645E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجو بر اساس نام، برند یا شماره بارکد..."
              className="w-full min-h-[44px] pr-10 pl-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm transition-all"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 md:pb-0">
            {(['همه', ...CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-[#0B5D47] text-white shadow-sm'
                    : 'bg-[#FAF7F2] border border-[#E6DFD3] text-[#2E3C36] hover:border-[#0B5D47]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Visual Retail Product Grid */}
      {filtered.length === 0 ? (
        <div className="store-card rounded-3xl p-12 text-center">
          <p className="text-sm font-bold text-[#14211C]">کالایی با این جستجو یافت نشد.</p>
          <p className="text-xs text-[#5B645E] mt-1">عبارت جستجو یا دسته‌بندی را تغییر دهید.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((product) => (
            <div
              key={product.barcode}
              className="group store-card store-card-interactive rounded-3xl overflow-hidden flex flex-col justify-between"
            >
              {/* Studio Product Photography */}
              <div className="relative aspect-[4/3] w-full overflow-hidden">
                <CategoryThumb
                  category={product.category}
                  barcode={product.barcode}
                  productName={product.name}
                  alt={product.name}
                  className="w-full h-full"
                  imgClassName="transition-transform duration-500 ease-out group-hover:scale-105"
                />
                {canManage && product.isCustom && (
                  <button
                    type="button"
                    onClick={() => onDeleteCustomProduct(product.barcode)}
                    title="حذف کالای سفارشی"
                    aria-label={`حذف ${product.name}`}
                    className="absolute top-3 left-3 min-h-[34px] min-w-[34px] rounded-xl bg-white/90 backdrop-blur-sm border border-[#E6DFD3] text-[#5B645E] hover:text-[#B91C1C] hover:bg-red-50 flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4">
                <div>
                  <p className="text-xs text-[#5B645E]">
                    {product.category} · {product.brand}
                  </p>
                  <h3 className="text-base font-bold text-[#14211C] mt-1 leading-snug">
                    {product.name}
                  </h3>

                  <div className="mt-3 flex items-baseline justify-between gap-2">
                    <span className="text-lg font-extrabold text-[#0B5D47] tabular-nums">
                      {formatToman(product.price)}
                    </span>
                    <span className="text-xs text-[#5B645E]">{product.unit}</span>
                  </div>

                  <p className="text-[11px] font-mono text-[#7A827C] mt-1.5" dir="ltr" style={{ textAlign: 'right' }}>
                    {product.barcode}
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-3 border-t border-[#EFEAE0]">
                  <button
                    type="button"
                    onClick={() => onAddToCart(product.barcode)}
                    className="btn-store-primary flex-1 min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>افزودن به سبد</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBarcodePreview(product)}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] hover:border-[#0B5D47] text-[#2E3C36] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    <span>بارکد</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Large Scannable Barcode Modal */}
      {barcodePreview && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1C16]/65 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setBarcodePreview(null)}
        >
          <div
            className="store-card animate-pop-in w-full max-w-sm rounded-3xl p-6 flex flex-col items-center text-center gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between">
              <span className="text-xs font-semibold text-[#5B645E]">بارکد قابل اسکن</span>
              <button
                type="button"
                onClick={() => setBarcodePreview(null)}
                aria-label="بستن"
                className="min-h-[36px] min-w-[36px] rounded-xl hover:bg-[#FAF7F2] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <h3 className="text-lg font-bold text-[#14211C]">{barcodePreview.name}</h3>
              <p className="text-xs text-[#5B645E] mt-1 tabular-nums">
                {barcodePreview.brand} · {barcodePreview.unit} · {formatToman(barcodePreview.price)}
              </p>
            </div>
            <div className="w-full py-5 px-4 rounded-2xl border border-[#E6DFD3] bg-[#FAF7F2] flex items-center justify-center">
              <BarcodeSvg code={barcodePreview.barcode} height={84} showLabel={true} />
            </div>
            <p className="text-xs text-[#5B645E] leading-relaxed">
              دوربین اسکنر را به سمت این بارکد بگیرید تا به صورت خودکار به سبد خرید اضافه شود.
            </p>
            <button
              type="button"
              onClick={() => {
                onAddToCart(barcodePreview.barcode);
                setBarcodePreview(null);
              }}
              className="btn-store-primary w-full min-h-[46px] rounded-xl text-sm font-semibold cursor-pointer"
            >
              افزودن مستقیم به سبد
            </button>
          </div>
        </div>
      )}

      {/* Add Custom Product Modal */}
      {showAddForm && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1C16]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="store-card animate-pop-in w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#EFEAE0] flex items-center justify-between">
              <h3 className="text-base font-bold text-[#14211C]">افزودن کالای جدید به کاتالوگ</h3>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                aria-label="بستن"
                className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#FAF7F2] flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateProduct} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                  نام کالا *
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="مثلاً کیک یزدی خانگی"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#2E3C36]">
                    شماره بارکد *
                  </label>
                  <button
                    type="button"
                    onClick={handleGenerateRandomEan}
                    className="text-xs font-semibold text-[#0B5D47] hover:underline cursor-pointer"
                  >
                    تولید بارکد EAN-13
                  </button>
                </div>
                <input
                  type="text"
                  dir="ltr"
                  value={newBarcode}
                  onChange={(e) => setNewBarcode(e.target.value)}
                  placeholder="626..."
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm font-mono text-center"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                    برند
                  </label>
                  <input
                    type="text"
                    value={newBrand}
                    onChange={(e) => setNewBrand(e.target.value)}
                    placeholder="برند کالا"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                    واحد / وزن
                  </label>
                  <input
                    type="text"
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    placeholder="۵۰۰ گرم"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                    قیمت (تومان) *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    placeholder="مثلاً ۷۵۰۰۰"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2E3C36] mb-1">
                    دسته‌بندی
                  </label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as ProductCategory)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] px-3 py-2.5 text-xs text-[#2E3C36]">
                <span className="flex items-center gap-1.5 font-medium">
                  <Sparkles className="w-3.5 h-3.5 text-[#0B5D47] shrink-0" />
                  تولید خودکار عکس محصول متناسب با نام کالا توسط AI
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoAiImage}
                  onClick={() => setAutoAiImage((v) => !v)}
                  className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${autoAiImage ? 'bg-[#0B5D47]' : 'bg-[#D6CEC0]'}`}
                >
                  <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${autoAiImage ? 'left-1' : 'left-5'}`} />
                </button>
              </div>

              {formError && (
                <p className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="btn-store-primary flex-1 min-h-[44px] rounded-xl text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{isSaving ? 'در حال ثبت و ساخت تصویر...' : 'ثبت کالا'}</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setShowAddForm(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD3] text-sm font-medium text-[#2E3C36] cursor-pointer"
                >
                  انصراف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
