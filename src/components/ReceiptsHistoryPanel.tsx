import { useMemo, useState } from 'react';
import { ReceiptText, Search, ChevronLeft, Trash2 } from 'lucide-react';
import type { Receipt } from '../types/store';
import {
  formatDateTimeFa,
  formatNumberFa,
  formatReceiptNumber,
  formatToman,
  toEnglishDigits,
} from '../utils/format';

interface ReceiptsHistoryPanelProps {
  receipts: Receipt[];
  onSelectReceipt: (receipt: Receipt) => void;
  onDeleteReceipt?: (id: string) => void;
  onGoToScanner: () => void;
}

export default function ReceiptsHistoryPanel({
  receipts,
  onSelectReceipt,
  onDeleteReceipt,
  onGoToScanner,
}: ReceiptsHistoryPanelProps) {
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = toEnglishDigits(query.trim().toLowerCase());
    if (!q) return receipts;
    return receipts.filter(
      (r) =>
        formatReceiptNumber(r).toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        r.trackingCode.includes(q) ||
        r.items.some((i) => i.product.name.toLowerCase().includes(q))
    );
  }, [receipts, query]);

  const totalSpent = useMemo(
    () => receipts.reduce((sum, r) => sum + r.total, 0),
    [receipts]
  );

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-5 animate-fade-up">
      <div className="store-card rounded-3xl p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-[#14211C]">آرشیو رسیدهای دیجیتال</h2>
            <p className="text-xs sm:text-sm text-[#5B645E] mt-0.5 tabular-nums">
              {receipts.length === 0
                ? 'هنوز رسیدی صادر نشده است'
                : `${formatNumberFa(receipts.length)} تراکنش · مجموع خرید ${formatToman(totalSpent)}`}
            </p>
          </div>
          {receipts.length > 0 && (
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-[#5B645E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="جستجوی شماره رسید یا کالا..."
                className="w-full min-h-[42px] pr-10 pl-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm transition-all"
              />
            </div>
          )}
        </div>
      </div>

      {receipts.length === 0 ? (
        <div className="store-card rounded-3xl p-12 flex flex-col items-center text-center gap-3">
          <div className="w-16 h-16 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] text-[#0B5D47]/75 flex items-center justify-center">
            <ReceiptText className="w-7 h-7" strokeWidth={1.6} />
          </div>
          <div>
            <p className="text-base font-bold text-[#14211C]">هنوز رسیدی ثبت نشده است</p>
            <p className="text-xs sm:text-sm text-[#5B645E] mt-1 max-w-sm leading-relaxed">
              پس از اسکن کالاها و تکمیل پرداخت، رسید دیجیتال با کد QR و امکان چاپ و دانلود در اینجا ذخیره می‌شود.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToScanner}
            className="btn-store-primary mt-2 min-h-[46px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
          >
            شروع خرید با اسکنر
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="store-card rounded-3xl p-10 text-center">
          <p className="text-sm font-semibold text-[#14211C]">رسیدی مطابق جستجوی شما پیدا نشد.</p>
        </div>
      ) : (
        <div className="store-card rounded-3xl divide-y divide-[#EFEAE0] overflow-hidden">
          {filtered.map((receipt) => {
            const qty = receipt.itemCount ?? receipt.items.reduce((s, i) => s + i.quantity, 0);
            return (
              <div
                key={receipt.id}
                className="p-4 sm:p-5 hover:bg-[#FAF7F2] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectReceipt(receipt)}
                  className="flex-1 text-right flex items-center gap-3.5 cursor-pointer min-w-0"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#0B5D47]/[0.09] text-[#0B5D47] flex items-center justify-center shrink-0">
                    <ReceiptText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#14211C] font-mono" dir="ltr">
                        {formatReceiptNumber(receipt)}
                      </span>
                      <span className="text-xs text-[#5B645E]">
                        {formatDateTimeFa(receipt.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-[#5B645E] mt-1 truncate tabular-nums">
                      {formatNumberFa(qty)} قلم کالا · {receipt.paymentLabel} · پیگیری{' '}
                      <span className="font-mono">{receipt.trackingCode}</span>
                    </p>
                  </div>
                </button>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pr-15 sm:pr-0">
                  <span className="text-base font-extrabold text-[#0B5D47] tabular-nums">
                    {formatToman(receipt.total)}
                  </span>

                  {onDeleteReceipt && pendingDelete === receipt.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteReceipt(receipt.id);
                          setPendingDelete(null);
                        }}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer"
                      >
                        حذف
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(null)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD3] text-xs text-[#2E3C36] cursor-pointer"
                      >
                        لغو
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      {onDeleteReceipt && (
                        <button
                          type="button"
                          onClick={() => setPendingDelete(receipt.id)}
                          aria-label={`حذف رسید ${receipt.id}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg text-[#7A827C] hover:text-[#B91C1C] hover:bg-red-50 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectReceipt(receipt)}
                        className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-[#14211C] hover:bg-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <span>مشاهده</span>
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
