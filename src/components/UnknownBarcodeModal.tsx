import { useState, type FormEvent } from 'react';
import { X, PackagePlus } from 'lucide-react';
import type { Product, ProductCategory } from '../types/store';
import { CATEGORIES } from '../data/products';
import { toEnglishDigits } from '../utils/format';

interface UnknownBarcodeModalProps {
  barcode: string;
  onClose: () => void;
  onSaveAndAdd: (product: Product) => void;
}

export default function UnknownBarcodeModal({
  barcode,
  onClose,
  onSaveAndAdd,
}: UnknownBarcodeModalProps) {
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('۱ عدد');
  const [price, setPrice] = useState('');
  const [category, setCategory] = useState<ProductCategory>('سایر');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    const numericPrice = Number(toEnglishDigits(price).replace(/[^0-9]/g, ''));

    if (!trimmedName) {
      setError('نام کالا را وارد کنید.');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      setError('قیمت کالا باید عددی بزرگ‌تر از صفر باشد.');
      return;
    }

    onSaveAndAdd({
      barcode,
      name: trimmedName,
      brand: brand.trim() || 'متفرقه',
      unit: unit.trim() || '۱ عدد',
      category,
      price: numericPrice,
      isCustom: true,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1C16]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="store-card animate-pop-in w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFEAE0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FCF3E3] text-[#A66A14] flex items-center justify-center">
              <PackagePlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#14211C]">ثبت بارکد جدید</h2>
              <p className="text-xs font-mono text-[#5B645E]" dir="ltr" style={{ textAlign: 'right' }}>
                {barcode}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#5B645E] hover:bg-[#FAF7F2] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          <p className="text-xs text-[#5B645E] leading-relaxed">
            این بارکد در لیست کالاهای فروشگاه ثبت نشده است. با تکمیل اطلاعات زیر، کالا به سبد خرید اضافه شده و برای اسکن‌های بعدی ذخیره می‌شود.
          </p>

          <div>
            <label htmlFor="new-prod-name" className="block text-xs font-semibold text-[#2E3C36] mb-1">
              نام کالا *
            </label>
            <input
              id="new-prod-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثلاً قهوه ترک"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="new-prod-brand" className="block text-xs font-semibold text-[#2E3C36] mb-1">
                برند
              </label>
              <input
                id="new-prod-brand"
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="مثلاً ریو"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
              />
            </div>
            <div>
              <label htmlFor="new-prod-unit" className="block text-xs font-semibold text-[#2E3C36] mb-1">
                واحد / وزن
              </label>
              <input
                id="new-prod-unit"
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="مثلاً ۲۵۰ گرم"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="new-prod-price" className="block text-xs font-semibold text-[#2E3C36] mb-1">
                قیمت (تومان) *
              </label>
              <input
                id="new-prod-price"
                type="text"
                inputMode="numeric"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="مثلاً ۱۲۰۰۰۰"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="new-prod-cat" className="block text-xs font-semibold text-[#2E3C36] mb-1">
                دسته‌بندی
              </label>
              <select
                id="new-prod-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductCategory)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:outline-none text-sm"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && (
            <p className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex gap-2.5 pt-2">
            <button
              type="submit"
              className="btn-store-primary flex-1 min-h-[46px] rounded-xl text-sm font-bold cursor-pointer"
            >
              ذخیره و افزودن به سبد
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] px-4 rounded-xl border border-[#E6DFD3] text-sm font-medium text-[#2E3C36] hover:bg-[#FAF7F2] cursor-pointer"
            >
              انصراف
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
