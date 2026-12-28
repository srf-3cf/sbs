import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  X,
  RotateCcw,
  AlertTriangle,
  ScanSearch,
  Loader2,
} from 'lucide-react';
import type { ItemVerifyResult, Product } from '../types/store';
import { formatNumberFa, formatToman } from '../utils/format';
import {
  captureVideoElementFrame,
  verifyScannedItem,
} from '../services/itemVerify';
import CategoryThumb from './CategoryThumb';

interface ItemVerificationModalProps {
  product: Product;
  getAuthToken: () => Promise<string | null>;
  onVerified: (product: Product, result: ItemVerifyResult) => void;
  onRejected: (product: Product, result: ItemVerifyResult) => void;
  onQuickApprove?: (product: Product) => void;
  requirePhotoScan?: boolean;
  onCancel: () => void;
}

export default function ItemVerificationModal({
  product,
  getAuthToken,
  onVerified,
  onRejected,
  onQuickApprove,
  requirePhotoScan = false,
  onCancel,
}: ItemVerificationModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ownedStreamRef = useRef<MediaStream | null>(null);
  const autoCapturedRef = useRef(false);
  const isMountedRef = useRef(true);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraHint, setCameraHint] = useState<string | null>(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<ItemVerifyResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);

  const stopOwnedStream = () => {
    if (ownedStreamRef.current) {
      ownedStreamRef.current.getTracks().forEach((track) => track.stop());
      ownedStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  // Reuse active #scanpay-reader video stream when available, or auto-open live camera in mandatory photo-scan mode
  useEffect(() => {
    isMountedRef.current = true;
    const existingReaderVideo = document.querySelector<HTMLVideoElement>('#scanpay-reader video');
    const existingStream = existingReaderVideo?.srcObject as MediaStream | null;
    let autoTimer: number | null = null;
    if (existingStream && existingStream.active && videoRef.current) {
      videoRef.current.srcObject = existingStream;
      videoRef.current.play().catch(() => {});
      setCameraActive(true);
      if (!requirePhotoScan && !autoCapturedRef.current) {
        autoCapturedRef.current = true;
        autoTimer = window.setTimeout(() => {
          if (videoRef.current) {
            const frame = captureVideoElementFrame(videoRef.current);
            if (frame) {
              void runVerification(frame);
            }
          }
        }, 350);
      }
    } else if (requirePhotoScan) {
      void startLocalCamera();
    }

    return () => {
      isMountedRef.current = false;
      if (autoTimer !== null) window.clearTimeout(autoTimer);
      stopOwnedStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-close modal quickly once verified so customer can immediately scan next item
  useEffect(() => {
    if (!result?.matched) return;
    const closeTimer = window.setTimeout(() => {
      onCancel();
    }, 950);
    return () => window.clearTimeout(closeTimer);
  }, [result?.matched, onCancel]);

  // Re-attach stream if returning from a snapshot retry
  useEffect(() => {
    if (!capturedImage && videoRef.current) {
      const existingReaderVideo = document.querySelector<HTMLVideoElement>('#scanpay-reader video');
      const stream = ownedStreamRef.current ?? (existingReaderVideo?.srcObject as MediaStream | null);
      if (stream && stream.active) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
        setCameraActive(true);
      }
    }
  }, [capturedImage]);

  const startLocalCamera = async () => {
    setCameraHint(null);
    setErrorMsg(null);
    setCameraLoading(true);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraHint('مرورگر از دسترسی مستقیم به دوربین پشتیبانی نمی‌کند. امکان ارسال عکس از گالری جهت پیشگیری از تقلب غیرفعال است.');
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        if (/permission|denied|notallowed/i.test(msg)) {
          throw primaryErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (!isMountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      ownedStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      if (isMountedRef.current) {
        setCameraActive(true);
      }
    } catch {
      if (isMountedRef.current) {
        setCameraHint('دسترسی به دوربین در دسترس نیست. لطفاً مجوز دوربین زنده را فعال کنید.');
      }
    } finally {
      if (isMountedRef.current) {
        setCameraLoading(false);
      }
    }
  };

  const runVerification = async (dataUrl: string) => {
    setCapturedImage(dataUrl);
    setResult(null);
    setErrorMsg(null);
    setServiceUnavailable(false);
    setAnalyzing(true);

    try {
      const token = await getAuthToken();
      if (!token) {
        setErrorMsg('نشست کاربری معتبر نیست. لطفاً دوباره وارد حساب شوید.');
        setAnalyzing(false);
        return;
      }
      const res = await verifyScannedItem({
        imageDataUrl: dataUrl,
        product,
        authToken: token,
      });
      if (!res.ok || !res.result) {
        setServiceUnavailable(Boolean(res.unavailable));
        setErrorMsg(res.error || 'بررسی تصویری ناموفق بود.');
        return;
      }
      setResult(res.result);
      if (res.result.matched) {
        onVerified(product, res.result);
      } else {
        onRejected(product, res.result);
      }
    } catch {
      setServiceUnavailable(true);
      setErrorMsg('خطا در ارتباط با سرور تطبیق تصویر.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleCapturePhoto = async () => {
    if (!videoRef.current) return;
    const frame = captureVideoElementFrame(videoRef.current);
    if (!frame) {
      setErrorMsg('فریم دوربین هنوز آماده نیست. یک لحظه صبر کنید و دوباره بزنید.');
      return;
    }
    await runVerification(frame);
  };

  const handleRetry = () => {
    setCapturedImage(null);
    setResult(null);
    setErrorMsg(null);
  };

  const boxStyle = result?.boundingBox
    ? {
        top: `${result.boundingBox[0] / 10}%`,
        left: `${result.boundingBox[1] / 10}%`,
        height: `${(result.boundingBox[2] - result.boundingBox[0]) / 10}%`,
        width: `${(result.boundingBox[3] - result.boundingBox[1]) / 10}%`,
      }
    : null;

  const verdictColor =
    result?.verdict === 'match'
      ? {
          border: 'border-emerald-400',
          corner: 'border-emerald-300',
          tag: 'bg-[#0B5D47] text-white border-emerald-300/40',
          panel: 'bg-[#0B5D47]/[0.07] border-[#0B5D47]/25 text-[#0B5D47]',
        }
      : result?.verdict === 'mismatch'
        ? {
            border: 'border-red-500',
            corner: 'border-red-400',
            tag: 'bg-[#B91C1C] text-white border-red-300/40',
            panel: 'bg-red-50 border-red-200 text-[#B91C1C]',
          }
        : {
            border: 'border-amber-400',
            corner: 'border-amber-300',
            tag: 'bg-[#A66A14] text-white border-amber-200/40',
            panel: 'bg-[#FCF3E3] border-[#E7C98F] text-[#8F590E]',
          };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1C16]/72 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="تطبیق تصویری ضدتقلب کالا"
    >
      <div className="bg-[#FAF7F2] w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl border border-[#E6DFD3] shadow-2xl max-h-[94vh] overflow-y-auto animate-pop-in">
        {/* Top Modal Header + 2-Step Indicator */}
        <div className="px-5 pt-4 pb-3.5 border-b border-[#E6DFD3] bg-white/80">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#0B5D47]/10 text-[#0B5D47] flex items-center justify-center shrink-0">
                <ScanSearch className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-[#14211C]">
                  {requirePhotoScan ? 'اسکن عکس کالا برای افزودن به سبد' : 'تأیید دو مرحله‌ای ضدتقلب'}
                </h2>
                <p className="text-xs text-[#5B645E]">
                  {requirePhotoScan
                    ? 'تصویر کالا را مقابل دوربین اسکن کنید تا پس از تأیید در قسمت پرداختی قرار گیرد'
                    : 'تطبیق تصویر واقعی کالا با بارکد اسکن‌شده'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label="بستن"
              className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#EFEAE0] text-[#5B645E] flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Minimal 2-Step Progress Line */}
          <div className="mt-3.5 flex items-center gap-2.5 text-xs font-semibold">
            <div className="flex items-center gap-1.5 text-[#0B5D47] shrink-0">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{requirePhotoScan ? '۱. انتخاب کالا' : '۱. بارکد تأیید شد'}</span>
            </div>
            <div className="h-[2px] flex-1 rounded-full bg-[#E6DFD3] overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${
                  result?.matched
                    ? 'w-full bg-[#0B5D47]'
                    : result?.verdict === 'mismatch'
                      ? 'w-full bg-[#B91C1C]'
                      : 'w-2/3 bg-[#C8821D]'
                }`}
              />
            </div>
            <div
              className={`flex items-center gap-1.5 shrink-0 ${
                result?.matched
                  ? 'text-[#0B5D47]'
                  : result?.verdict === 'mismatch'
                    ? 'text-[#B91C1C]'
                    : 'text-[#A66A14]'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-current/12 flex items-center justify-center text-[11px] font-bold">
                ۲
              </span>
              <span>{requirePhotoScan ? 'اسکن عکس و افزودن به پرداخت' : 'تشخیص شیء'}</span>
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Expected Scanned Product Summary */}
          <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-white border border-[#E6DFD3]">
            <CategoryThumb
              category={product.category}
              barcode={product.barcode}
              productName={product.name}
              alt={product.name}
              className="w-16 h-16 rounded-xl shrink-0 ring-1 ring-black/5"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-[#5B645E]">
                {requirePhotoScan ? 'کالای انتخاب‌شده جهت اسکن عکس' : 'کالای مورد انتظار طبق بارکد'}
              </p>
              <p className="text-sm sm:text-base font-bold text-[#14211C] truncate">
                {product.name}
              </p>
              <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums truncate">
                {product.brand} · {product.category} · {product.unit} ·{' '}
                <span className="font-bold text-[#0B5D47]">{formatToman(product.price)}</span>
              </p>
            </div>
          </div>

          {/* Camera / Snapshot / Bounding Box Detection Stage */}
          <div className="relative isolate w-full aspect-[4/3] scanner-idle-surface rounded-2xl overflow-hidden border border-[#E6DFD3] flex items-center justify-center">
            {/* Live Video Feed (hidden visually when showing captured image) */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${
                !capturedImage && cameraActive ? 'block' : 'hidden'
              }`}
            />

            {/* Idle state before camera/photo */}
            {!capturedImage && !cameraActive && (
              <div className="absolute inset-0 scanner-grid-pattern flex flex-col items-center justify-center p-5 text-center gap-3">
                <div className="w-14 h-14 rounded-2xl bg-white/10 border border-white/20 text-[#F4CA7B] flex items-center justify-center">
                  <Camera className="w-7 h-7" strokeWidth={1.6} />
                </div>
                <div className="max-w-xs">
                  <p className="text-white text-sm font-bold">
                    خودِ کالا را مقابل دوربین زنده قرار دهید
                  </p>
                  <p className="text-white/75 text-xs mt-1 leading-relaxed">
                    برای جلوگیری از تقلب، تأیید فقط با دوربین زنده انجام می‌شود و هوش مصنوعی تصویر لحظه‌ای جنس را با بارکد تطبیق می‌دهد.
                  </p>
                </div>
                {cameraHint && (
                  <p className="text-[11px] text-[#F4CA7B] bg-black/35 px-3 py-1.5 rounded-lg max-w-xs">
                    {cameraHint}
                  </p>
                )}
              </div>
            )}

            {/* Live target frame */}
            {!capturedImage && cameraActive && (
              <div
                className="pointer-events-none absolute inset-0 z-10 flex flex-col"
                style={{ transform: 'translateZ(0)' }}
              >
                <div className="flex-1" style={{ backgroundColor: 'rgba(6, 19, 15, 0.45)' }} />
                <div className="flex items-stretch shrink-0 h-[66%]">
                  <div className="flex-1" style={{ backgroundColor: 'rgba(6, 19, 15, 0.45)' }} />
                  <div className="relative w-[68%] shrink-0 border border-white/80">
                    <span className="absolute top-0 right-0 w-7 h-7 border-t-[4px] border-r-[4px] border-[#F4CA7B]" />
                    <span className="absolute top-0 left-0 w-7 h-7 border-t-[4px] border-l-[4px] border-[#F4CA7B]" />
                    <span className="absolute bottom-0 right-0 w-7 h-7 border-b-[4px] border-r-[4px] border-[#F4CA7B]" />
                    <span className="absolute bottom-0 left-0 w-7 h-7 border-b-[4px] border-l-[4px] border-[#F4CA7B]" />
                  </div>
                  <div className="flex-1" style={{ backgroundColor: 'rgba(6, 19, 15, 0.45)' }} />
                </div>
                <div
                  className="flex-1 flex items-center justify-center px-3"
                  style={{ backgroundColor: 'rgba(6, 19, 15, 0.45)' }}
                >
                  <span className="text-[11px] sm:text-xs font-medium text-white/95 bg-[#091812]/85 px-3 py-1 rounded-lg border border-white/15">
                    بسته‌بندی کالا را داخل کادر نگه دارید
                  </span>
                </div>
              </div>
            )}

            {/* Captured photo + AI Analysis or Object Detection Bounding Box */}
            {capturedImage && (
              <div className="relative w-full h-full bg-[#0B1C16] flex items-center justify-center p-2">
                <div className="relative inline-block max-w-full max-h-full leading-none">
                  <img
                    src={capturedImage}
                    alt="تصویر گرفته‌شده از کالا"
                    referrerPolicy="no-referrer"
                    className="block max-w-full max-h-[360px] w-auto h-auto rounded-lg"
                  />

                  {/* Real Object Detection Bounding Box Overlay (aligned 1:1 with exact image bounds) */}
                  {!analyzing && result && boxStyle && (
                    <div
                      style={boxStyle}
                      className={`absolute border-[3px] rounded-xl pointer-events-none transition-all animate-pop-in ${verdictColor.border}`}
                    >
                      <span
                        className={`absolute -top-7 right-0 text-[11px] font-bold px-2.5 py-0.5 rounded-lg border whitespace-nowrap shadow-md ${verdictColor.tag}`}
                      >
                        {result.detectedObject} · {formatNumberFa(result.confidence)}٪
                      </span>
                    </div>
                  )}
                </div>

                {/* Scanning animation overlay while AI analyzes */}
                {analyzing && (
                  <div className="absolute inset-0 bg-[#0B1C16]/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3">
                    <div className="relative w-24 h-24 rounded-2xl border-2 border-[#F4CA7B]/60 overflow-hidden flex items-center justify-center">
                      <Loader2 className="w-8 h-8 text-[#F4CA7B] animate-spin" />
                      <div className="absolute inset-x-1 top-1/2 h-[2px] bg-gradient-to-l from-transparent via-emerald-300 to-transparent animate-scan-line" />
                    </div>
                    <span className="text-xs sm:text-sm font-semibold text-white bg-[#091812]/80 px-4 py-1.5 rounded-xl border border-white/15">
                      در حال تشخیص شیء و بررسی تطابق با بارکد...
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Error Banner + Quick Catalog Fallback */}
          {errorMsg && (
            <div className="space-y-2.5 text-xs sm:text-sm text-[#B91C1C] bg-red-50 border border-red-200 rounded-xl px-3.5 py-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {!requirePhotoScan && onQuickApprove && (serviceUnavailable || errorMsg) && (
                <button
                  type="button"
                  onClick={() => {
                    onQuickApprove(product);
                    onCancel();
                  }}
                  className="btn-store-primary w-full min-h-[42px] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>افزودن فوری کالا از روی بارکد (بدون انتظار API)</span>
                </button>
              )}
            </div>
          )}

          {/* Verification Result Card */}
          {result && (
            <div className={`rounded-2xl border p-4 space-y-2 animate-fade-up ${verdictColor.panel}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-extrabold text-sm">
                  {result.verdict === 'match' ? (
                    <ShieldCheck className="w-5 h-5 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-5 h-5 shrink-0" />
                  )}
                  <span>
                    {result.verdict === 'match'
                      ? 'تطابق تأیید شد — کالا به سبد اضافه شد'
                      : result.verdict === 'mismatch'
                        ? 'هشدار تقلب / عدم تطابق کالا!'
                        : 'تصویر واضح نیست — افزودن به سبد متوقف شد'}
                  </span>
                </div>
                <span className="text-xs font-bold tabular-nums shrink-0">
                  اطمینان {formatNumberFa(result.confidence)}٪
                </span>
              </div>

              <p className="text-xs leading-relaxed opacity-95">{result.reason}</p>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] opacity-90 pt-1">
                <span>شیء تشخیص‌داده‌شده: <strong>{result.detectedObject}</strong></span>
                <span>دسته‌بندی: <strong>{result.detectedCategory}</strong></span>
                <span>
                  سطح ریسک:{' '}
                  <strong>
                    {result.fraudRisk === 'low'
                      ? 'کم'
                      : result.fraudRisk === 'medium'
                        ? 'متوسط'
                        : 'بالا'}
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Action Buttons (Live Camera Only) */}
          {result?.matched ? (
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                className="btn-store-primary flex-1 min-h-[48px] rounded-xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>ادامه خرید و اسکن کالای بعدی</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {!capturedImage ? (
                <div>
                  {cameraActive ? (
                    <button
                      type="button"
                      onClick={handleCapturePhoto}
                      disabled={analyzing}
                      className="btn-store-primary w-full min-h-[48px] px-4 rounded-xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>
                        {requirePhotoScan
                          ? 'اسکن عکس کالا و افزودن به سبد پرداخت'
                          : 'ثبت فریم زنده و بررسی ضدتقلب'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startLocalCamera}
                      disabled={cameraLoading || analyzing}
                      className="btn-store-primary w-full min-h-[48px] px-4 rounded-xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{cameraLoading ? 'در حال اتصال...' : 'فعال‌سازی دوربین زنده'}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleRetry}
                    disabled={analyzing}
                    className="btn-store-primary min-h-[48px] px-4 rounded-xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>ثبت مجدد با دوربین زنده</span>
                  </button>
                  <button
                    type="button"
                    onClick={onCancel}
                    disabled={analyzing}
                    className="min-h-[48px] px-4 rounded-xl bg-white border border-[#E6DFD3] hover:bg-red-50 hover:border-red-200 hover:text-[#B91C1C] text-[#2E3C36] text-sm font-semibold cursor-pointer transition-colors"
                  >
                    لغو این کالا
                  </button>
                </div>
              )}

              {!capturedImage && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {!requirePhotoScan && onQuickApprove ? (
                    <button
                      type="button"
                      onClick={() => {
                        onQuickApprove(product);
                        onCancel();
                      }}
                      disabled={analyzing}
                      className="text-xs font-semibold text-[#0B5D47] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>افزودن فوری از روی بارکد</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-[#5B645E]">
                      {requirePhotoScan
                        ? 'افزودن به سبد پرداخت فقط پس از اسکن عکس کالا انجام می‌شود'
                        : 'تأیید فقط از طریق دوربین زنده'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={onCancel}
                    className="text-xs text-[#5B645E] hover:text-[#B91C1C] cursor-pointer"
                  >
                    انصراف از افزودن
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
