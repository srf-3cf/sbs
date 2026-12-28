import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Smartphone,
  Loader2,
  ArrowRight,
  AlertCircle,
  ScanBarcode,
  LogIn,
  ShieldCheck,
  ReceiptText,
  Zap,
} from 'lucide-react';
import { formatPhoneDisplay, useAuth } from '../context/AuthContext';
import { formatNumberFa, toEnglishDigits } from '../utils/format';
import { STORE_HERO_IMAGE } from '../utils/storeVisuals';

interface AuthGateProps {
  storeName: string;
}

export default function AuthGate({ storeName }: AuthGateProps) {
  const {
    pendingPhone,
    previewOtpCode,
    otpMode,
    authError,
    sendPhoneOtp,
    verifyPhoneOtp,
    resetPhoneOtp,
    signInWithGoogle,
  } = useAuth();

  const [showAdminGoogle, setShowAdminGoogle] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [resendTimer, setResendTimer] = useState(0);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [heroFailed, setHeroFailed] = useState(false);

  const otpInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (pendingPhone && otpInputRef.current) {
      otpInputRef.current.focus();
    }
  }, [pendingPhone]);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const t = setInterval(() => {
      setResendTimer((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [resendTimer]);

  const handleSendOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    setLocalError(null);
    setSending(true);
    try {
      const targetPhone = pendingPhone ?? phoneInput;
      const result = await sendPhoneOtp(targetPhone);
      if (result.ok) {
        setResendTimer(45);
        setOtpInput('');
      } else {
        setLocalError(result.error ?? 'ارسال کد تأیید ناموفق بود.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setVerifying(true);
    try {
      const result = await verifyPhoneOtp(otpInput);
      if (!result.ok) {
        setLocalError(result.error ?? 'کد تأیید نامعتبر است.');
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleEditPhone = () => {
    resetPhoneOtp();
    setOtpInput('');
    setLocalError(null);
    setResendTimer(0);
  };

  const displayedError = localError || authError;

  return (
    <div className="min-h-screen bg-store-canvas flex flex-col lg:grid lg:grid-cols-12">
      {/* Visual Editorial Retail Panel (Full-bleed on desktop, crisp banner on mobile) */}
      <div className="relative lg:col-span-7 min-h-[230px] sm:min-h-[270px] lg:min-h-screen overflow-hidden bg-[#0E221B] flex flex-col justify-between p-6 sm:p-10 lg:p-14">
        {!heroFailed && (
          <img
            src={STORE_HERO_IMAGE}
            alt="فضای داخلی فروشگاه هوشمند اسکن‌پی"
            referrerPolicy="no-referrer"
            onError={() => setHeroFailed(true)}
            className="absolute inset-0 w-full h-full object-cover scale-[1.01]"
          />
        )}
        {/* Measured emerald-charcoal scrim for crisp text legibility */}
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#091812]/95 via-[#0B221A]/70 to-[#0B221A]/45"
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-gradient-to-l from-[#091812]/60 via-transparent to-transparent"
          aria-hidden="true"
        />

        {/* Brand line */}
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-white/12 backdrop-blur-md border border-white/20 text-white flex items-center justify-center">
            <ScanBarcode className="w-5 h-5" strokeWidth={1.9} />
          </div>
          <span className="text-lg font-extrabold text-white tracking-tight">
            {storeName}
          </span>
        </div>

        {/* Storefront Headline & Highlights */}
        <div className="relative z-10 mt-8 lg:mt-0 max-w-xl animate-fade-up">
          <p className="text-xs sm:text-sm font-medium text-[#F4CA7B]">
            خرید هوشمند بدون انتظار در صف صندوق
          </p>
          <h1
            className="mt-2.5 text-2xl sm:text-4xl lg:text-[42px] font-extrabold text-white leading-[1.35] tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            بارکد را اسکن کنید، لحظه‌ای پرداخت نمایید و رسید دیجیتال بگیرید
          </h1>
          <p className="hidden sm:block mt-4 text-sm sm:text-base text-white/80 leading-relaxed max-w-lg">
            همراه فروشگاه با دوربین موبایل خود کالاها را به سبد اضافه کنید، کد تخفیف بزنید و فاکتور رسمی با کد QR را همان لحظه دریافت کنید.
          </p>

          <div className="hidden sm:grid grid-cols-3 gap-5 mt-8 pt-6 border-t border-white/18 text-white/90">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[#F4CA7B]">
                <Zap className="w-4 h-4" strokeWidth={1.9} />
                <span className="text-xs font-semibold">اسکن فوری</span>
              </div>
              <p className="text-xs text-white/70 leading-relaxed">
                تشخیص سریع انواع بارکد فروشگاهی
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[#F4CA7B]">
                <ShieldCheck className="w-4 h-4" strokeWidth={1.9} />
                <span className="text-xs font-semibold">ورود ایمن</span>
              </div>
              <p className="text-xs text-white/70 leading-relaxed">
                تأیید هویت با کد یکبار مصرف موبایل
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[#F4CA7B]">
                <ReceiptText className="w-4 h-4" strokeWidth={1.9} />
                <span className="text-xs font-semibold">رسید ماندگار</span>
              </div>
              <p className="text-xs text-white/70 leading-relaxed">
                چاپ، دانلود تصویر و QR خروج
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Right / Bottom Entry Form Stage */}
      <div className="lg:col-span-5 flex-1 flex flex-col items-center justify-center p-5 sm:p-8 lg:p-12">
        <div className="w-full max-w-md animate-pop-in">
          <div className="store-card rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="space-y-1.5">
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#14211C] tracking-tight">
                {showAdminGoogle
                  ? 'ورود پرسنل و مدیر'
                  : pendingPhone
                  ? 'تأیید شماره موبایل'
                  : 'خوش آمدید'}
              </h2>
              <p className="text-xs sm:text-sm text-[#5B645E] leading-relaxed">
                {showAdminGoogle
                  ? 'این بخش مخصوص مدیر و فروشندگان تأییدشده فروشگاه است.'
                  : pendingPhone
                  ? 'کد ۶ رقمی صادرشده برای ادامه ورود را ثبت کنید.'
                  : 'برای شروع اسکن بارکد و خرید، شماره موبایل خود را وارد کنید.'}
              </p>
            </div>

            {!showAdminGoogle ? (
              !pendingPhone ? (
                <form onSubmit={handleSendOtp} className="space-y-4">
                  <div>
                    <label
                      htmlFor="gate-phone-input"
                      className="flex items-center gap-1.5 text-xs font-semibold text-[#2E3C36] mb-2"
                    >
                      <Smartphone className="w-4 h-4 text-[#0B5D47]" />
                      <span>شماره موبایل</span>
                    </label>
                    <input
                      id="gate-phone-input"
                      type="tel"
                      inputMode="tel"
                      dir="ltr"
                      autoFocus
                      required
                      value={phoneInput}
                      onChange={(e) => {
                        setPhoneInput(e.target.value);
                        setLocalError(null);
                      }}
                      placeholder="09123456789"
                      className="w-full min-h-[52px] px-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-base font-mono tracking-wider text-center transition-all"
                    />
                    <p className="text-xs text-[#6B736E] mt-2 leading-relaxed">
                      کد تأیید ۶ رقمی بلافاصله برای ورود به فروشگاه صادر می‌شود.
                    </p>
                  </div>

                  {displayedError && (
                    <div className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-3 text-xs text-[#B91C1C] flex items-start gap-2 leading-relaxed">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <p>{displayedError}</p>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={sending || !phoneInput.trim()}
                    className="btn-store-primary w-full min-h-[52px] rounded-2xl text-sm sm:text-base font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {sending ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>در حال ارسال کد تأیید...</span>
                      </>
                    ) : (
                      <span>دریافت کد تأیید (OTP)</span>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="flex items-center justify-between gap-2 text-xs pb-2 border-b border-[#EFEAE0]">
                    <span className="text-[#5B645E]">
                      کد برای{' '}
                      <strong className="font-mono text-[#14211C]" dir="ltr">
                        {formatPhoneDisplay(pendingPhone)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleEditPhone}
                      className="text-[#0B5D47] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap hover:opacity-80"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                      <span>تغییر شماره</span>
                    </button>
                  </div>

                  {otpMode === 'preview' && previewOtpCode && (
                    <div className="rounded-2xl bg-[#FCF3E3] border border-[#E9D1A1] px-4 py-3.5 text-center space-y-1">
                      <p className="text-[11px] font-medium text-[#7A5012]">
                        کد تأیید موقت (درگاه پیامک هنوز متصل نشده)
                      </p>
                      <button
                        type="button"
                        onClick={() => setOtpInput(previewOtpCode)}
                        className="font-mono text-2xl font-extrabold tracking-[0.35em] text-[#0B5D47] cursor-pointer hover:opacity-75 transition-opacity"
                        title="برای درج خودکار کلیک کنید"
                        dir="ltr"
                      >
                        {previewOtpCode}
                      </button>
                      <p className="text-[11px] text-[#7A5012]/80">
                        برای درج خودکار، روی عدد بالا کلیک کنید.
                      </p>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="gate-otp-input"
                      className="block text-xs font-semibold text-[#2E3C36] mb-2"
                    >
                      کد تأیید ۶ رقمی
                    </label>
                    <input
                      ref={otpInputRef}
                      id="gate-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      dir="ltr"
                      maxLength={6}
                      value={otpInput}
                      onChange={(e) => {
                        setOtpInput(toEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 6));
                        setLocalError(null);
                      }}
                      placeholder="• • • • • •"
                      className="w-full min-h-[56px] px-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-2xl font-mono tracking-[0.45em] text-center transition-all"
                    />
                  </div>

                  {displayedError && (
                    <div className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]">
                      {displayedError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={verifying || otpInput.length !== 6}
                    className="btn-store-primary w-full min-h-[52px] rounded-2xl text-sm sm:text-base font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {verifying ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>در حال تأیید...</span>
                      </>
                    ) : (
                      <span>تأیید و ورود به فروشگاه</span>
                    )}
                  </button>

                  <div className="text-center pt-1">
                    <button
                      type="button"
                      disabled={resendTimer > 0 || sending}
                      onClick={() => void handleSendOtp()}
                      className="text-xs font-semibold text-[#5B645E] hover:text-[#0B5D47] disabled:opacity-60 cursor-pointer"
                    >
                      {resendTimer > 0
                        ? `ارسال مجدد کد تا ${formatNumberFa(resendTimer)} ثانیه دیگر`
                        : 'دریافت مجدد کد تأیید'}
                    </button>
                  </div>
                </form>
              )
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAdminGoogle(false);
                      setLocalError(null);
                    }}
                    className="text-xs font-semibold text-[#0B5D47] flex items-center gap-1 cursor-pointer hover:opacity-80"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>بازگشت به ورود خریدار</span>
                  </button>
                </div>
                {displayedError && (
                  <div className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]">
                    {displayedError}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="btn-store-primary w-full min-h-[50px] rounded-2xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  <span>ادامه با حساب گوگل</span>
                </button>
              </div>
            )}

            {!showAdminGoogle && !pendingPhone && (
              <div className="pt-4 border-t border-[#EFEAE0] space-y-3 text-center">
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="w-full min-h-[46px] rounded-2xl bg-[#FAF7F2] hover:bg-[#F2ECE1] border border-[#E6DFD3] text-[#14211C] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4 text-[#0B5D47]" />
                  <span>ورود با حساب گوگل (پیشنهادی برای ثبت رسید)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdminGoogle(true);
                    setLocalError(null);
                  }}
                  className="text-xs font-medium text-[#5B645E] hover:text-[#0B5D47] transition-colors cursor-pointer"
                >
                  ورود پرسنل و مدیر با حساب گوگل
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
