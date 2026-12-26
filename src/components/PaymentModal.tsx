import { useEffect, useState, type FormEvent } from 'react';
import {
  CreditCard,
  Wallet,
  QrCode,
  X,
  Lock,
  CheckCircle2,
  Loader2,
  Plus,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { PaymentMethod } from '../types/store';
import {
  detectIranianBank,
  formatCardNumber,
  formatNumberFa,
  formatToman,
  maskCardNumber,
  toEnglishDigits,
} from '../utils/format';

interface PaymentModalProps {
  total: number;
  itemCount: number;
  walletBalance: number;
  onTopUpWallet: (amount: number) => void;
  onClose: () => void;
  onConfirmPayment: (details: {
    method: PaymentMethod;
    paymentLabel: string;
    cardMasked?: string;
    bankName?: string;
    customerNote?: string;
  }) => void;
}

export default function PaymentModal({
  total,
  itemCount,
  walletBalance,
  onTopUpWallet,
  onClose,
  onConfirmPayment,
}: PaymentModalProps) {
  const [method, setMethod] = useState<PaymentMethod>('card');
  const [cardNumber, setCardNumber] = useState('6037 - 9912 - 4815 - 7304');
  const [expiry, setExpiry] = useState('07/09');
  const [cvv2, setCvv2] = useState('482');
  const [otp, setOtp] = useState('');
  const [otpTimer, setOtpTimer] = useState(0);
  const [customerNote, setCustomerNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const detectedBank = detectIranianBank(cardNumber);
  const rawCardDigits = toEnglishDigits(cardNumber).replace(/\D/g, '');
  const insufficientWallet = walletBalance < total;

  useEffect(() => {
    if (otpTimer <= 0) return;
    const t = setInterval(() => {
      setOtpTimer((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [otpTimer]);

  const handleRequestOtp = () => {
    const generated = String(Math.floor(100000 + Math.random() * 899999));
    setOtp(generated);
    setOtpTimer(120);
    setError(null);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (method === 'card') {
      if (rawCardDigits.length !== 16) {
        setError('لطفاً شماره کارت ۱۶ رقمی را کامل وارد کنید.');
        return;
      }
      if (!/^\d{2}\/\d{2}$/.test(toEnglishDigits(expiry.trim()))) {
        setError('تاریخ انقضا را به صورت ماه/سال (مثلاً 07/09) وارد کنید.');
        return;
      }
      if (toEnglishDigits(cvv2).replace(/\D/g, '').length < 3) {
        setError('کد CVV2 باید حداقل ۳ رقم باشد.');
        return;
      }
      if (toEnglishDigits(otp).replace(/\D/g, '').length < 4) {
        setError('لطفاً رمز دوم پویا را وارد کنید یا دکمه دریافت رمز پویا را بزنید.');
        return;
      }
    }

    if (method === 'wallet' && insufficientWallet) {
      setError('موجودی کیف پول کافی نیست. می‌توانید موجودی را شارژ کنید یا روش کارت بانکی را انتخاب کنید.');
      return;
    }

    setProcessing(true);
    setTimeout(() => {
      if (method === 'card') {
        onConfirmPayment({
          method: 'card',
          paymentLabel: 'پرداخت اینترنتی شتاب',
          cardMasked: maskCardNumber(rawCardDigits),
          bankName: detectedBank ?? 'کارت شتاب',
          customerNote: customerNote.trim() || undefined,
        });
      } else if (method === 'wallet') {
        onConfirmPayment({
          method: 'wallet',
          paymentLabel: 'کیف پول اسکن‌پی',
          customerNote: customerNote.trim() || undefined,
        });
      } else {
        onConfirmPayment({
          method: 'qr',
          paymentLabel: 'پرداخت با QR بانکی',
          customerNote: customerNote.trim() || undefined,
        });
      }
    }, 1200);
  };

  const formatExpiry = (val: string) => {
    const d = toEnglishDigits(val).replace(/\D/g, '').slice(0, 4);
    if (d.length >= 3) return `${d.slice(0, 2)}/${d.slice(2)}`;
    return d;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1C16]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
    >
      <div className="store-card animate-pop-in w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-y-auto">
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2.5">
          <div className="w-10 h-1 rounded-full bg-[#D6CEC0]" />
        </div>

        {/* Header */}
        <div className="px-5 py-4 border-b border-[#EFEAE0] flex items-center justify-between gap-3">
          <div>
            <h2 id="payment-modal-title" className="text-lg font-extrabold text-[#14211C]">
              تکمیل پرداخت
            </h2>
            <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums">
              {formatNumberFa(itemCount)} قلم کالا · مبلغ نهایی {formatToman(total)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            aria-label="بستن"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#5B645E] hover:bg-[#FAF7F2] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 flex flex-col gap-5">
          {/* Amount Summary Bar */}
          <div className="rounded-2xl bg-[#0B5D47]/[0.07] border border-[#0B5D47]/18 px-4 py-3.5 flex items-center justify-between">
            <span className="text-sm font-semibold text-[#14211C]">مبلغ قابل پرداخت</span>
            <span className="text-xl font-extrabold text-[#0B5D47] tabular-nums">
              {formatToman(total)}
            </span>
          </div>

          {/* Method Segmented Control */}
          <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#FAF7F2] border border-[#E6DFD3] rounded-2xl">
            <button
              type="button"
              onClick={() => {
                setMethod('card');
                setError(null);
              }}
              className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                method === 'card'
                  ? 'bg-white text-[#0B5D47] shadow-sm'
                  : 'text-[#5B645E] hover:text-[#14211C]'
              }`}
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span>کارت شتاب</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('wallet');
                setError(null);
              }}
              className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                method === 'wallet'
                  ? 'bg-white text-[#0B5D47] shadow-sm'
                  : 'text-[#5B645E] hover:text-[#14211C]'
              }`}
            >
              <Wallet className="w-4 h-4 shrink-0" />
              <span>کیف پول</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('qr');
                setError(null);
              }}
              className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                method === 'qr'
                  ? 'bg-white text-[#0B5D47] shadow-sm'
                  : 'text-[#5B645E] hover:text-[#14211C]'
              }`}
            >
              <QrCode className="w-4 h-4 shrink-0" />
              <span>کد QR</span>
            </button>
          </div>

          {/* Method Body */}
          {method === 'card' && (
            <div className="space-y-3.5">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="card-num" className="text-xs font-semibold text-[#2E3C36]">
                    شماره کارت (۱۶ رقم)
                  </label>
                  {detectedBank && (
                    <span className="text-xs font-semibold text-[#A66A14]">{detectedBank}</span>
                  )}
                </div>
                <input
                  id="card-num"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={cardNumber}
                  onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                  placeholder="6037 - 9912 - 0000 - 0000"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm font-mono tracking-wider text-center transition-all"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="card-exp" className="block text-xs font-semibold text-[#2E3C36] mb-1.5">
                    تاریخ انقضا
                  </label>
                  <input
                    id="card-exp"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={expiry}
                    onChange={(e) => setExpiry(formatExpiry(e.target.value))}
                    placeholder="MM/YY"
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm font-mono text-center transition-all"
                  />
                </div>
                <div>
                  <label htmlFor="card-cvv" className="block text-xs font-semibold text-[#2E3C36] mb-1.5">
                    CVV2
                  </label>
                  <input
                    id="card-cvv"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={4}
                    value={cvv2}
                    onChange={(e) => setCvv2(toEnglishDigits(e.target.value).replace(/\D/g, ''))}
                    placeholder="123"
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm font-mono text-center transition-all"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="card-otp" className="block text-xs font-semibold text-[#2E3C36] mb-1.5">
                  رمز دوم پویا
                </label>
                <div className="flex gap-2">
                  <input
                    id="card-otp"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={8}
                    value={otp}
                    onChange={(e) => setOtp(toEnglishDigits(e.target.value).replace(/\D/g, ''))}
                    placeholder="دریافت رمز پویا"
                    className="flex-1 min-h-[46px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm font-mono tracking-widest text-center transition-all"
                  />
                  <button
                    type="button"
                    onClick={handleRequestOtp}
                    disabled={otpTimer > 0}
                    className="min-h-[46px] px-4 rounded-xl border border-[#0B5D47] text-[#0B5D47] hover:bg-[#0B5D47]/5 disabled:opacity-60 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {otpTimer > 0
                      ? `${formatNumberFa(otpTimer)} ثانیه`
                      : 'درخواست رمز پویا'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {method === 'wallet' && (
            <div className="rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm text-[#5B645E]">موجودی فعلی کیف پول</span>
                <span className="text-base font-bold text-[#14211C] tabular-nums">
                  {formatToman(walletBalance)}
                </span>
              </div>
              {insufficientWallet ? (
                <div className="flex flex-col gap-2.5 pt-2 border-t border-[#E6DFD3]">
                  <p className="text-xs text-[#B91C1C]">
                    موجودی فعلی برای پرداخت این فاکتور کافی نیست.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onTopUpWallet(Math.max(500_000, total - walletBalance + 200_000));
                      setError(null);
                    }}
                    className="min-h-[42px] px-4 rounded-xl border border-[#0B5D47] text-[#0B5D47] hover:bg-[#0B5D47]/5 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>افزایش موجودی آزمایشی کیف پول</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-[#0B5D47] pt-2 border-t border-[#E6DFD3]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="tabular-nums">
                    موجودی پس از پرداخت: {formatToman(walletBalance - total)}
                  </span>
                </div>
              )}
            </div>
          )}

          {method === 'qr' && (
            <div className="rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] p-5 flex flex-col items-center text-center gap-3">
              <div className="p-3 rounded-2xl bg-white border border-[#E6DFD3] shadow-xs">
                <QRCodeSVG
                  value={`SCANPAY:PAY:${total}:POS-4821`}
                  size={156}
                  level="M"
                  fgColor="#14211C"
                />
              </div>
              <p className="text-sm font-semibold text-[#14211C]">
                اسکن با اپلیکیشن بانکی یا همراه بانک
              </p>
              <p className="text-xs text-[#5B645E] max-w-xs leading-relaxed">
                پس از اسکن و تأیید مبلغ {formatToman(total)} در موبایل‌بانک، دکمه تأیید پرداخت زیر را بزنید.
              </p>
            </div>
          )}

          {/* Optional Note */}
          <div>
            <label htmlFor="receipt-note" className="block text-xs font-medium text-[#5B645E] mb-1.5">
              یادداشت روی رسید (اختیاری)
            </label>
            <input
              id="receipt-note"
              type="text"
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              placeholder="مثلاً خرید هفتگی منزل"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm transition-all"
            />
          </div>

          {error && (
            <div className="text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
              {error}
            </div>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={processing || (method === 'wallet' && insufficientWallet)}
            className="btn-store-primary w-full min-h-[52px] rounded-2xl text-sm sm:text-base font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            {processing ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>در حال پردازش و صدور رسید...</span>
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                <span>
                  {method === 'qr'
                    ? 'تأیید پرداخت و دریافت رسید'
                    : `پرداخت ${formatToman(total)}`}
                </span>
              </>
            )}
          </button>

          <p className="text-[11px] text-center text-[#6B736E]">
            محیط شبیه‌سازی‌شده پرداخت برای نمایش فرایند · لطفاً از اطلاعات واقعی کارت بانکی استفاده نکنید.
          </p>
        </form>
      </div>
    </div>
  );
}
