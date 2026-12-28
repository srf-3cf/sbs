import { useState } from 'react';
import {
  CheckCircle2,
  Printer,
  Download,
  Share2,
  Copy,
  Check,
  RotateCcw,
  ArrowRight,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { Receipt } from '../types/store';
import {
  buildReceiptPlainText,
  downloadReceiptAsPng,
  formatDateTimeFa,
  formatNumberFa,
  formatReceiptNumber,
  formatToman,
} from '../utils/format';
import BarcodeSvg from './BarcodeSvg';

interface DigitalReceiptViewProps {
  receipt: Receipt;
  onNewPurchase?: () => void;
  onBack?: () => void;
}

export default function DigitalReceiptView({
  receipt,
  onNewPurchase,
  onBack,
}: DigitalReceiptViewProps) {
  const [copied, setCopied] = useState(false);
  const displayReceiptNumber = formatReceiptNumber(receipt);

  const qrPayload = JSON.stringify({
    store: receipt.storeName,
    number: displayReceiptNumber,
    id: receipt.id,
    ref: receipt.trackingCode,
    total: receipt.total,
    date: receipt.createdAt,
    items: receipt.items.length,
  });

  const handlePrint = () => {
    window.print();
  };

  const handleCopy = async () => {
    const text = buildReceiptPlainText(receipt);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback textarea copy
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleShare = async () => {
    const text = buildReceiptPlainText(receipt);
    if (navigator.share) {
      try {
        await navigator.share({
          title: `رسید خرید ${displayReceiptNumber}`,
          text,
        });
        return;
      } catch {
        // User cancelled or unsupported — fall back to copy
      }
    }
    handleCopy();
  };

  const totalItemsQty =
    receipt.items.length > 0
      ? receipt.items.reduce((s, i) => s + i.quantity, 0)
      : (receipt.itemCount ?? 0);

  return (
    <div className="max-w-xl mx-auto flex flex-col gap-5 pb-6 animate-fade-up">
      {onBack && (
        <div className="no-print">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-3.5 rounded-xl text-sm font-medium text-[#2E3C36] hover:bg-white border border-transparent hover:border-[#E6DFD3] flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            <span>بازگشت به لیست رسیدها</span>
          </button>
        </div>
      )}

      {/* Printable Digital Receipt Paper */}
      <div
        id="printable-receipt"
        className="bg-white border border-[#E6DFD3] rounded-t-3xl overflow-hidden receipt-paper-shadow"
      >
        {/* Top boutique emerald & saffron confirmation stripe */}
        <div
          className="h-2.5"
          style={{
            background:
              receipt.status === 'refunded'
                ? 'linear-gradient(90deg, #991B1B 0%, #DC2626 100%)'
                : 'linear-gradient(90deg, #0B5D47 0%, #0E7056 68%, #C8821D 100%)',
          }}
        />

        <div className="p-6 sm:p-8 flex flex-col gap-5">
          {/* Status & Store Identity */}
          <div className="flex flex-col items-center text-center gap-2">
            <div
              className={`animate-check-ring w-14 h-14 rounded-2xl flex items-center justify-center ${
                receipt.status === 'refunded'
                  ? 'bg-red-50 text-[#B91C1C]'
                  : 'bg-[#0B5D47]/10 text-[#0B5D47]'
              }`}
            >
              <CheckCircle2 className="w-7 h-7" strokeWidth={2} />
            </div>
            <h2 className={`text-xl sm:text-2xl font-extrabold ${receipt.status === 'refunded' ? 'text-[#B91C1C]' : 'text-[#14211C]'}`}>
              {receipt.status === 'refunded' ? 'مرجوع‌شده' : 'پرداخت موفق'}
            </h2>
            <p className="text-sm font-semibold text-[#2E3C36]">
              {receipt.storeName}
            </p>
            <p className="text-xs text-[#5B645E]">
              {formatDateTimeFa(receipt.createdAt)} · پایانه{' '}
              <span className="font-mono">{receipt.terminalId}</span>
            </p>
          </div>

          {/* Receipt ID & Tracking Grid */}
          <div className="grid grid-cols-2 gap-3 py-3.5 border-y border-dashed border-[#D6CEC0] text-xs">
            <div>
              <p className="text-[#5B645E]">شماره رسید</p>
              <p className="font-mono font-semibold text-[#14211C] mt-0.5 text-sm" dir="ltr" style={{ textAlign: 'right' }}>
                {displayReceiptNumber}
              </p>
            </div>
            <div className="text-left">
              <p className="text-[#5B645E]">کد پیگیری بانکی</p>
              <p className="font-mono font-semibold text-[#14211C] mt-0.5 text-sm" dir="ltr">
                {receipt.trackingCode}
              </p>
            </div>
          </div>

          {/* Itemized Table */}
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-[#5B645E] pb-2 border-b border-[#EFEAE0]">
              <span>شرح کالا ({formatNumberFa(totalItemsQty)} عدد)</span>
              <span>مبلغ کل</span>
            </div>
            <ul className="divide-y divide-[#F3EFE7]">
              {receipt.items.map((item) => (
                <li
                  key={item.product.barcode}
                  className="py-3 flex items-start justify-between gap-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[#14211C]">
                      {item.product.name}
                    </p>
                    <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums">
                      {formatNumberFa(item.quantity)} × {formatToman(item.product.price)}
                      {' · '}
                      {item.product.brand}
                    </p>
                  </div>
                  <span className="font-bold text-[#14211C] whitespace-nowrap tabular-nums">
                    {formatToman(item.product.price * item.quantity)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Totals Breakdown */}
          <div className="pt-3.5 border-t border-dashed border-[#D6CEC0] space-y-2 text-sm">
            <div className="flex items-center justify-between text-[#5B645E]">
              <span>جمع کل کالاها</span>
              <span className="tabular-nums">{formatToman(receipt.subtotal)}</span>
            </div>
            {receipt.discountAmount > 0 && (
              <div className="flex items-center justify-between text-[#A66A14] font-medium">
                <span>
                  تخفیف {receipt.discountCode ? `(${receipt.discountCode})` : ''}
                </span>
                <span className="tabular-nums">- {formatToman(receipt.discountAmount)}</span>
              </div>
            )}
            {receipt.vatEnabled && receipt.vatAmount > 0 && (
              <div className="flex items-center justify-between text-[#5B645E]">
                <span>مالیات بر ارزش افزوده (۱۰٪)</span>
                <span className="tabular-nums">{formatToman(receipt.vatAmount)}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-2.5 border-t border-[#EFEAE0]">
              <span className="text-base font-bold text-[#14211C]">مبلغ پرداخت‌شده</span>
              <span className="text-xl font-extrabold text-[#0B5D47] tabular-nums">
                {formatToman(receipt.total)}
              </span>
            </div>
          </div>

          {/* Payment Info */}
          <div className="rounded-2xl bg-[#FAF7F2] border border-[#EFEAE0] px-4 py-3 text-xs flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#5B645E]">روش پرداخت</span>
              <span className="font-semibold text-[#14211C]">{receipt.paymentLabel}</span>
            </div>
            {receipt.cardMasked && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#5B645E]">
                  کارت {receipt.bankName ?? ''}
                </span>
                <span className="font-mono text-[#14211C]" dir="ltr">
                  {receipt.cardMasked}
                </span>
              </div>
            )}
            {receipt.customerNote && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#EFEAE0] mt-1">
                <span className="text-[#5B645E]">یادداشت</span>
                <span className="text-[#14211C]">{receipt.customerNote}</span>
              </div>
            )}
          </div>

          {/* QR Verification & Receipt Barcode */}
          <div className="pt-2 flex flex-col items-center gap-3 text-center">
            <div className="p-3 bg-white border border-[#E6DFD3] rounded-2xl shadow-xs">
              <QRCodeSVG
                value={qrPayload}
                size={116}
                level="M"
                fgColor="#14211C"
              />
            </div>
            <p className="text-[11px] text-[#5B645E]">
              برای خروج از فروشگاه یا پیگیری سفارش، این کد QR را ارائه دهید.
            </p>
            <BarcodeSvg code={receipt.trackingCode} height={38} showLabel={true} className="mt-1 px-2" />
          </div>
        </div>

        {/* Serrated thermal receipt bottom edge matching warm store canvas */}
        <div className="w-full h-3 bg-[#F6F2EA]" aria-hidden="true">
          <svg className="w-full h-full block" preserveAspectRatio="none" viewBox="0 0 400 12">
            <path
              d="M0,0 L400,0 L390,12 L380,0 L370,12 L360,0 L350,12 L340,0 L330,12 L320,0 L310,12 L300,0 L290,12 L280,0 L270,12 L260,0 L250,12 L240,0 L230,12 L220,0 L210,12 L200,0 L190,12 L180,0 L170,12 L160,0 L150,12 L140,0 L130,12 L120,0 L110,12 L100,0 L90,12 L80,0 L70,12 L60,0 L50,12 L40,0 L30,12 L20,0 L10,12 L0,0 Z"
              fill="#FFFFFF"
            />
          </svg>
        </div>
      </div>

      {/* Receipt Actions */}
      <div className="no-print grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => downloadReceiptAsPng(receipt)}
          className="btn-store-primary min-h-[46px] px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>دانلود تصویر</span>
        </button>
        <button
          type="button"
          onClick={handlePrint}
          className="min-h-[46px] px-3 rounded-xl bg-white border border-[#E6DFD3] hover:border-[#0B5D47] text-[#14211C] text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Printer className="w-4 h-4 shrink-0" />
          <span>چاپ رسید</span>
        </button>
        <button
          type="button"
          onClick={handleCopy}
          className="min-h-[46px] px-3 rounded-xl bg-white border border-[#E6DFD3] hover:border-[#0B5D47] text-[#14211C] text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          {copied ? <Check className="w-4 h-4 text-[#0B5D47] shrink-0" /> : <Copy className="w-4 h-4 shrink-0" />}
          <span>{copied ? 'کپی شد' : 'کپی متن'}</span>
        </button>
        <button
          type="button"
          onClick={handleShare}
          className="min-h-[46px] px-3 rounded-xl bg-white border border-[#E6DFD3] hover:border-[#0B5D47] text-[#14211C] text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Share2 className="w-4 h-4 shrink-0" />
          <span>اشتراک‌گذاری</span>
        </button>
      </div>

      {onNewPurchase && (
        <button
          type="button"
          onClick={onNewPurchase}
          className="no-print w-full min-h-[50px] rounded-2xl bg-[#14211C] hover:bg-[#22352E] text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          <span>شروع خرید جدید و بازگشت به اسکنر</span>
        </button>
      )}
    </div>
  );
}
