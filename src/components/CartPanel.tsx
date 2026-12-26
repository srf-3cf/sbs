import { useState, type FormEvent } from 'react';
import {
  Minus,
  Plus,
  Trash2,
  ShoppingBag,
  Tag,
  ArrowLeft,
  X,
} from 'lucide-react';
import type { CartItem, DiscountCode } from '../types/store';
import { formatNumberFa, formatToman } from '../utils/format';
import { PROMO_CODES } from '../data/products';
import CategoryThumb from './CategoryThumb';

interface CartPanelProps {
  items: CartItem[];
  onUpdateQuantity: (barcode: string, delta: number) => void;
  onRemoveItem: (barcode: string) => void;
  onClearCart: () => void;
  appliedDiscount: DiscountCode | null;
  onApplyDiscount: (discount: DiscountCode | null) => void;
  onLookupPromo?: (code: string) => Promise<DiscountCode | null>;
  vatEnabled: boolean;
  vatPercent?: number;
  onToggleVat: () => void;
  onProceedToCheckout: () => void;
  onGoToScanner?: () => void;
  isStandalone?: boolean;
}

export default function CartPanel({
  items,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  appliedDiscount,
  onApplyDiscount,
  onLookupPromo,
  vatEnabled,
  vatPercent = 10,
  onToggleVat,
  onProceedToCheckout,
  onGoToScanner,
  isStandalone = false,
}: CartPanelProps) {
  const [promoInput, setPromoInput] = useState('');
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoLoading, setPromoLoading] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const totalCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = items.reduce((sum, i) => sum + i.product.price * i.quantity, 0);

  let discountAmount = 0;
  if (appliedDiscount && subtotal >= appliedDiscount.minTotal) {
    discountAmount =
      appliedDiscount.type === 'percent'
        ? Math.round((subtotal * appliedDiscount.value) / 100)
        : Math.min(appliedDiscount.value, subtotal);
  }
  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const vatAmount = vatEnabled ? Math.round((taxableAmount * vatPercent) / 100) : 0;
  const finalTotal = taxableAmount + vatAmount;

  const handlePromoSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPromoError(null);
    const code = promoInput.trim().toUpperCase();
    if (!code) return;
    setPromoLoading(true);
    try {
      let found: DiscountCode | null | undefined = null;
      if (onLookupPromo) {
        found = await onLookupPromo(code);
      }
      if (!found) {
        found = PROMO_CODES.find((p) => p.code === code) ?? null;
      }
      if (!found) {
        setPromoError('کد تخفیف معتبر نیست یا منقضی شده است.');
        return;
      }
      if (subtotal < found.minTotal) {
        setPromoError(`حداقل مبلغ برای این کد ${formatToman(found.minTotal)} است.`);
        return;
      }
      onApplyDiscount(found);
      setPromoInput('');
    } finally {
      setPromoLoading(false);
    }
  };

  return (
    <div className={`store-card rounded-3xl flex flex-col overflow-hidden ${isStandalone ? 'max-w-3xl mx-auto animate-fade-up' : 'h-full'}`}>
      {/* Panel Header */}
      <div className="px-5 py-4 border-b border-[#EFEAE0] flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-[#14211C]">
            سبد خرید
          </h2>
          <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums">
            {totalCount === 0
              ? 'هنوز کالایی اسکن نشده'
              : `${formatNumberFa(totalCount)} قلم کالا · ${formatNumberFa(items.length)} ردیف`}
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex items-center gap-2">
            {confirmClear ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearCart();
                    setConfirmClear(false);
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  حذف همه
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD3] text-xs text-[#2E3C36] cursor-pointer"
                >
                  انصراف
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-[#5B645E] hover:text-[#B91C1C] hover:bg-red-50 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>خالی کردن</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Items List */}
      <div className="flex-1 overflow-y-auto px-5 py-2 min-h-[220px] max-h-[430px]">
        {items.length === 0 ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center py-8 gap-3">
            <div className="w-16 h-16 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] flex items-center justify-center text-[#0B5D47]/75">
              <ShoppingBag className="w-7 h-7" strokeWidth={1.6} />
            </div>
            <div>
              <p className="text-sm font-bold text-[#14211C]">سبد خرید شما خالی است</p>
              <p className="text-xs text-[#5B645E] mt-1 max-w-[260px] leading-relaxed">
                بارکد کالاها را با دوربین اسکن کنید یا از بخش پیشنهادهای سریع، محصولی انتخاب نمایید.
              </p>
            </div>
            {isStandalone && onGoToScanner && (
              <button
                type="button"
                onClick={onGoToScanner}
                className="btn-store-primary mt-2 min-h-[44px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
              >
                رفتن به اسکنر دوربین
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-[#EFEAE0]">
            {items.map(({ product, quantity }) => (
              <li key={product.barcode} className="py-3.5 flex flex-col gap-2.5 animate-pop-in">
                <div className="flex items-start gap-3">
                  <CategoryThumb
                    category={product.category}
                    barcode={product.barcode}
                    productName={product.name}
                    alt={product.name}
                    className="w-16 h-16 rounded-xl shrink-0 border border-[#EAE2D4] shadow-xs"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#14211C] leading-snug">
                      {product.name}
                    </p>
                    <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums">
                      {product.brand} · {product.unit} · فی {formatToman(product.price)}
                    </p>
                    <p className="text-[11px] font-mono text-[#7A827C] mt-0.5" dir="ltr" style={{ textAlign: 'right' }}>
                      {product.barcode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(product.barcode)}
                    aria-label={`حذف ${product.name}`}
                    className="min-h-[34px] min-w-[34px] rounded-lg text-[#7A827C] hover:text-[#B91C1C] hover:bg-red-50 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 pr-[68px]">
                  <div className="inline-flex items-center gap-1 bg-[#FAF7F2] border border-[#E6DFD3] rounded-xl p-0.5">
                    <button
                      type="button"
                      onClick={() => onUpdateQuantity(product.barcode, -1)}
                      aria-label={`کاهش تعداد ${product.name}`}
                      className="min-h-[34px] min-w-[34px] rounded-lg bg-white flex items-center justify-center text-[#14211C] hover:text-[#0B5D47] shadow-xs transition-colors cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="min-w-[32px] text-center text-sm font-bold text-[#14211C] tabular-nums">
                      {formatNumberFa(quantity)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdateQuantity(product.barcode, 1)}
                      aria-label={`افزایش تعداد ${product.name}`}
                      className="min-h-[34px] min-w-[34px] rounded-lg bg-white flex items-center justify-center text-[#14211C] hover:text-[#0B5D47] shadow-xs transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <p className="text-sm font-bold text-[#14211C] tabular-nums">
                    {formatToman(product.price * quantity)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Totals & Checkout Action */}
      <div className="px-5 py-4 border-t border-[#EFEAE0] bg-[#FAF7F2] flex flex-col gap-3.5">
        {items.length > 0 && (
          <>
            {/* Discount Code */}
            {appliedDiscount ? (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#FCF3E3] border border-[#E9D1A1] text-xs">
                <div className="flex items-center gap-2 text-[#7A5012] font-semibold">
                  <Tag className="w-3.5 h-3.5" />
                  <span>{appliedDiscount.label}</span>
                  <span className="font-mono">({appliedDiscount.code})</span>
                </div>
                <button
                  type="button"
                  onClick={() => onApplyDiscount(null)}
                  className="text-[#5B645E] hover:text-[#B91C1C] font-medium cursor-pointer"
                >
                  حذف
                </button>
              </div>
            ) : (
              <div>
                <form onSubmit={handlePromoSubmit} className="flex gap-2">
                  <input
                    type="text"
                    value={promoInput}
                    onChange={(e) => {
                      setPromoInput(e.target.value);
                      setPromoError(null);
                    }}
                    placeholder="کد تخفیف (مثلاً OFF10)"
                    className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E6DFD3] focus:border-[#0B5D47] focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-xs placeholder:text-[#7A827C] transition-all"
                  />
                  <button
                    type="submit"
                    disabled={promoLoading}
                    className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD3] bg-white hover:border-[#0B5D47] hover:text-[#0B5D47] disabled:opacity-60 text-xs font-semibold text-[#14211C] cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {promoLoading ? '...' : 'اعمال'}
                  </button>
                </form>
                {promoError && (
                  <p className="text-xs text-[#B91C1C] mt-1.5">{promoError}</p>
                )}
              </div>
            )}

            {/* VAT Toggle */}
            <div className="flex items-center justify-between gap-2 text-xs text-[#2E3C36] select-none">
              <button
                type="button"
                onClick={onToggleVat}
                className="cursor-pointer text-right"
              >
                محاسبه مالیات بر ارزش افزوده ({formatNumberFa(vatPercent)}٪)
              </button>
              <button
                type="button"
                role="switch"
                aria-label="محاسبه مالیات بر ارزش افزوده"
                aria-checked={vatEnabled}
                onClick={onToggleVat}
                className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                  vatEnabled ? 'bg-[#0B5D47]' : 'bg-[#CFC8BA]'
                }`}
              >
                <span
                  className={`absolute top-1 w-4 h-4 rounded-full bg-white shadow-xs transition-all ${
                    vatEnabled ? 'left-1' : 'left-5'
                  }`}
                />
              </button>
            </div>
          </>
        )}

        {/* Invoice Breakdown */}
        <div className="space-y-1.5 pt-1 text-sm">
          <div className="flex items-center justify-between text-[#5B645E] text-xs sm:text-sm">
            <span>جمع کل کالاها</span>
            <span className="tabular-nums">{formatToman(subtotal)}</span>
          </div>
          {discountAmount > 0 && (
            <div className="flex items-center justify-between text-[#A66A14] font-medium text-xs sm:text-sm">
              <span>تخفیف</span>
              <span className="tabular-nums">- {formatToman(discountAmount)}</span>
            </div>
          )}
          {vatEnabled && vatAmount > 0 && (
            <div className="flex items-center justify-between text-[#5B645E] text-xs sm:text-sm">
              <span>مالیات ارزش افزوده ({formatNumberFa(vatPercent)}٪)</span>
              <span className="tabular-nums">{formatToman(vatAmount)}</span>
            </div>
          )}
          <div className="flex items-center justify-between pt-2.5 border-t border-[#E6DFD3]">
            <span className="font-bold text-[#14211C]">مبلغ قابل پرداخت</span>
            <span className="text-lg sm:text-xl font-extrabold text-[#0B5D47] tabular-nums">
              {formatToman(finalTotal)}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onProceedToCheckout}
          disabled={items.length === 0}
          className="btn-store-primary w-full min-h-[50px] px-5 rounded-2xl text-sm sm:text-base font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <span>ادامه و پرداخت</span>
          <ArrowLeft className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
