import { ShoppingBag, Sparkles, Plus } from 'lucide-react';
import type { ManagerBasketShowcase } from '../types/store';
import { formatNumberFa, formatToman } from '../utils/format';
import CategoryThumb from './CategoryThumb';

interface CuratedBasketsSectionProps {
  baskets: ManagerBasketShowcase[];
  onAddBasketToCart: (basket: ManagerBasketShowcase) => void;
  onAddSingleItem?: (barcode: string) => void;
}

const STYLE_LABELS: Record<ManagerBasketShowcase['stylePreset'], string> = {
  'wicker-morning': 'چیدمان سبد حصیری',
  'marble-botanical': 'چیدمان لوکس مرمر',
  'emerald-gift': 'بسته‌بندی هدیه زمردی',
  'artisan-wood': 'چیدمان چوبی فروشگاه',
};

export default function CuratedBasketsSection({
  baskets,
  onAddBasketToCart,
  onAddSingleItem,
}: CuratedBasketsSectionProps) {
  if (baskets.length === 0) return null;

  return (
    <section className="store-card rounded-3xl p-4 sm:p-6 space-y-4 animate-fade-up">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#FCF3E3] text-[#A66A14] border border-[#E7C98F]/60 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#14211C]">
              سبدهای پیشنهادی چیده‌شده توسط مدیر
            </h2>
            <p className="text-xs text-[#5B645E]">
              اقلام منتخب با چیدمان تصویری اختصاصی و افزودن یکجای سبد به خرید
            </p>
          </div>
        </div>
        <span className="text-xs font-semibold text-[#0B5D47] tabular-nums">
          {formatNumberFa(baskets.length)} سبد ویژه
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {baskets.map((basket) => {
          const itemCount = basket.items.reduce((s, it) => s + it.quantity, 0);
          return (
            <article
              key={basket.id}
              className="group rounded-3xl border border-[#E6DFD3] bg-[#FAF7F2] overflow-hidden flex flex-col justify-between store-card-interactive"
            >
              {/* Stylish 16:9 AI Basket Editorial Hero Image */}
              <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#0E221B]">
                <img
                  src={basket.heroImageUrl}
                  alt={basket.title}
                  loading="lazy"
                  className="w-full h-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                />
                <div
                  className="absolute inset-0 bg-gradient-to-t from-[#0A1B15]/90 via-[#0A1B15]/25 to-transparent"
                  aria-hidden="true"
                />
                <div className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-[#0B1C16]/75 backdrop-blur-md border border-white/15 text-[11px] font-medium text-[#F4CA7B]">
                  {STYLE_LABELS[basket.stylePreset]}
                </div>
                <div className="absolute bottom-3 inset-x-4 flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base sm:text-lg font-extrabold text-white truncate">
                      {basket.title}
                    </h3>
                    {basket.subtitle && (
                      <p className="text-xs text-white/80 mt-0.5 line-clamp-1">
                        {basket.subtitle}
                      </p>
                    )}
                  </div>
                  <span className="text-xs font-bold text-white bg-[#0B5D47]/95 border border-emerald-300/30 px-2.5 py-1 rounded-lg whitespace-nowrap tabular-nums">
                    {formatNumberFa(itemCount)} قلم
                  </span>
                </div>
              </div>

              {/* Individual Item Strip with Stylish AI Thumbnails */}
              <div className="p-4 space-y-3.5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {basket.items.map((item) => (
                    <div
                      key={`${basket.id}-${item.barcode}`}
                      onClick={() => onAddSingleItem?.(item.barcode)}
                      role={onAddSingleItem ? 'button' : undefined}
                      tabIndex={onAddSingleItem ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (onAddSingleItem && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          onAddSingleItem(item.barcode);
                        }
                      }}
                      className={`p-2 rounded-xl bg-white border border-[#E6DFD3] flex items-center gap-2 ${
                        onAddSingleItem
                          ? 'hover:border-[#0B5D47] cursor-pointer transition-colors'
                          : ''
                      }`}
                    >
                      <CategoryThumb
                        category={item.category}
                        barcode={item.barcode}
                        productName={item.name}
                        alt={item.name}
                        className="w-11 h-11 rounded-lg shrink-0 ring-1 ring-black/5"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-[#14211C] truncate">
                          {item.name}
                        </p>
                        <p className="text-[10px] text-[#5B645E] tabular-nums truncate">
                          {formatNumberFa(item.quantity)}× · {formatToman(item.price)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2.5 border-t border-[#E6DFD3] flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-[#5B645E]">مجموع سبد منتخب</p>
                    <p className="text-base font-extrabold text-[#0B5D47] tabular-nums">
                      {formatToman(basket.totalPrice)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddBasketToCart(basket)}
                    className="btn-store-primary min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ShoppingBag className="w-4 h-4" />
                    <Plus className="w-3.5 h-3.5 -mr-1" />
                    <span>افزودن کل سبد به خرید</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
