import { useEffect, useRef, useState, useCallback, type FormEvent } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  CameraOff,
  SwitchCamera,
  Flashlight,
  FlashlightOff,
  Volume2,
  VolumeX,
  Keyboard,
  CheckCircle2,
  AlertCircle,
  Plus,
  Zap,
  ShieldCheck,
  ScanSearch,
} from 'lucide-react';
import type { Product, ScanMode } from '../types/store';
import { formatToman, toEnglishDigits } from '../utils/format';
import CategoryThumb from './CategoryThumb';

interface ScannerPanelProps {
  onBarcodeDetected: (barcode: string) => void;
  onQuickSelectProduct: (barcode: string) => void;
  onSelectQuickSuggestion?: (barcode: string) => void;
  scanMode: ScanMode;
  onScanModeChange: (mode: ScanMode) => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  sampleProducts: Product[];
  lastScanFeedback: {
    barcode: string;
    name: string;
    price?: number;
    found: boolean;
    timestamp: number;
  } | null;
  lastRecognizedItem?: {
    product: Product;
    timestamp: number;
  } | null;
  onRequestVisualVerify?: (product: Product) => void;
  isPaused?: boolean;
}

const READER_ELEMENT_ID = 'scanpay-reader';

const SUPPORTED_FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.QR_CODE,
];

function computeBarcodeBoxSize(containerWidth: number, containerHeight: number) {
  const safeW = Math.max(240, containerWidth);
  const safeH = Math.max(180, containerHeight);
  const width = Math.round(Math.max(200, Math.min(safeW - 36, Math.min(460, safeW * 0.78))));
  const height = Math.round(Math.max(120, Math.min(safeH - 68, Math.min(200, safeH * 0.48))));
  return { width, height };
}

interface TrackedBarcodeBox {
  left: number;
  top: number;
  width: number;
  height: number;
  value: string;
}

type BarcodeDetectorLike = {
  detect: (
    src: HTMLVideoElement | ImageBitmapSource
  ) => Promise<Array<{ rawValue?: string; boundingBox?: DOMRectReadOnly }>>;
};

type BarcodeDetectorCtorLike = new (opts?: { formats?: string[] }) => BarcodeDetectorLike;

function mapVideoRectToContainer(
  video: HTMLVideoElement,
  container: HTMLElement,
  box: DOMRectReadOnly
): { left: number; top: number; width: number; height: number } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cw = container.clientWidth;
  const ch = container.clientHeight;
  if (!vw || !vh || !cw || !ch) return null;

  // Match CSS object-fit: cover scaling and centering
  const scale = Math.max(cw / vw, ch / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  const offsetX = (cw - renderedW) / 2;
  const offsetY = (ch - renderedH) / 2;

  const left = Math.max(4, Math.min(cw - 24, box.x * scale + offsetX));
  const top = Math.max(4, Math.min(ch - 24, box.y * scale + offsetY));
  const right = Math.max(left + 24, Math.min(cw - 4, (box.x + box.width) * scale + offsetX));
  const bottom = Math.max(top + 20, Math.min(ch - 4, (box.y + box.height) * scale + offsetY));

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
  };
}

export default function ScannerPanel({
  onBarcodeDetected,
  onQuickSelectProduct,
  onSelectQuickSuggestion,
  scanMode,
  onScanModeChange,
  soundEnabled,
  onToggleSound,
  sampleProducts,
  lastScanFeedback,
  lastRecognizedItem,
  onRequestVisualVerify,
  isPaused = false,
}: ScannerPanelProps) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const viewfinderRef = useRef<HTMLDivElement | null>(null);
  const lastCodeRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const onDetectedRef = useRef(onBarcodeDetected);
  const isPausedRef = useRef(isPaused);
  onDetectedRef.current = onBarcodeDetected;
  isPausedRef.current = isPaused;

  const [isScanning, setIsScanning] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [scanBoxSize, setScanBoxSize] = useState<{ width: number; height: number }>({
    width: 320,
    height: 156,
  });
  const [trackedBox, setTrackedBox] = useState<TrackedBarcodeBox | null>(null);
  const [lockedCode, setLockedCode] = useState<string | null>(null);
  const lockedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = viewfinderRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setScanBoxSize(computeBarcodeBoxSize(rect.width, rect.height));
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateSize);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  const stopScanner = useCallback(async () => {
    const instance = scannerRef.current;
    if (!instance) {
      setIsScanning(false);
      setTorchOn(false);
      setTorchSupported(false);
      return;
    }
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
      instance.clear();
    } catch {
      // Ignore cleanup race errors
    } finally {
      scannerRef.current = null;
      setIsScanning(false);
      setTorchOn(false);
      setTorchSupported(false);
    }
  }, []);

  const triggerLockedHighlight = useCallback((code: string) => {
    setLockedCode(code);
    if (lockedTimerRef.current !== null) {
      window.clearTimeout(lockedTimerRef.current);
    }
    lockedTimerRef.current = window.setTimeout(() => {
      setLockedCode(null);
      setTrackedBox(null);
      lockedTimerRef.current = null;
    }, 1100);
  }, []);

  const handleDecoded = useCallback((decodedText: string) => {
    if (isPausedRef.current) return;
    const cleaned = toEnglishDigits(decodedText).trim();
    if (!cleaned) return;
    const now = Date.now();
    // 1.0s debounce for identical barcode so consecutive fast scans feel snappy without accidental duplicates
    if (cleaned === lastCodeRef.current.code && now - lastCodeRef.current.time < 1000) {
      return;
    }
    lastCodeRef.current = { code: cleaned, time: now };
    triggerLockedHighlight(cleaned);
    onDetectedRef.current(cleaned);
  }, [triggerLockedHighlight]);

  const startScanner = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      setCameraError(null);
      setIsStarting(true);

      try {
        await stopScanner();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError(
            'مرورگر شما از دسترسی مستقیم به دوربین پشتیبانی نمی‌کند. می‌توانید بارکد را به صورت دستی وارد کنید.'
          );
          setIsStarting(false);
          return;
        }

        const scanner = new Html5Qrcode(READER_ELEMENT_ID, {
          formatsToSupport: SUPPORTED_FORMATS,
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true,
          },
          verbose: false,
        });
        scannerRef.current = scanner;

        // High-FPS scanning with crisp 720p stream so barcodes lock in fast
        const scanConfig = {
          fps: 24,
          videoConstraints: {
            facingMode: mode,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        };

        try {
          await scanner.start(
            { facingMode: mode },
            scanConfig,
            (decodedText) => handleDecoded(decodedText),
            () => {
              // Frame without barcode — silent
            }
          );
        } catch (primaryErr) {
          const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          if (/permission|denied|notallowed/i.test(primaryMsg)) {
            throw primaryErr;
          }
          // Desktop/laptop webcams often reject facingMode constraints; fall back to first available deviceId
          const cameras = await Html5Qrcode.getCameras().catch(() => []);
          if (!cameras || cameras.length === 0) {
            throw primaryErr;
          }
          const preferred =
            mode === 'environment'
              ? cameras.find((c) => /back|rear|environment/i.test(c.label)) ?? cameras[0]
              : cameras.find((c) => /front|user|face/i.test(c.label)) ?? cameras[0];
          await scanner.start(
            preferred.id,
            { fps: 24 },
            (decodedText) => handleDecoded(decodedText),
            () => {
              // Frame without barcode — silent
            }
          );
        }

        setIsScanning(true);

        // Check torch capability cleanly
        try {
          const capabilities = scanner.getRunningTrackCapabilities() as { torch?: boolean };
          setTorchSupported(Boolean(capabilities && capabilities.torch));
        } catch {
          setTorchSupported(false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/permission|denied|notallowed/i.test(msg)) {
          setCameraError(
            'دسترسی به دوربین داده نشد. لطفاً مجوز دوربین را در مرورگر فعال کنید یا بارکد را به صورت دستی وارد کنید.'
          );
        } else if (/notfound|device/i.test(msg)) {
          setCameraError(
            'دوربینی روی این دستگاه شناسایی نشد. از ورود دستی بارکد یا انتخاب کالاهای زیر استفاده کنید.'
          );
        } else {
          setCameraError(
            'راه‌اندازی دوربین با خطا مواجه شد. می‌توانید بارکد را به صورت دستی وارد یا از کالاهای زیر انتخاب کنید.'
          );
        }
        scannerRef.current = null;
        setIsScanning(false);
      } finally {
        setIsStarting(false);
      }
    },
    [facingMode, handleDecoded, stopScanner]
  );

  // Real-time native BarcodeDetector tracking box loop when camera is open
  useEffect(() => {
    if (!isScanning) {
      setTrackedBox(null);
      return;
    }
    const BarcodeDetectorCtor = (window as unknown as {
      BarcodeDetector?: BarcodeDetectorCtorLike;
    }).BarcodeDetector;
    if (!BarcodeDetectorCtor) return;

    let cancelled = false;
    let detector: BarcodeDetectorLike | null = null;
    try {
      detector = new BarcodeDetectorCtor({
        formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
      });
    } catch {
      return;
    }

    let timerId: number | null = null;
    const tick = async () => {
      if (cancelled) return;
      if (!isPausedRef.current && detector && viewfinderRef.current) {
        const video = document.querySelector<HTMLVideoElement>(`#${READER_ELEMENT_ID} video`);
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          try {
            const hits = await detector.detect(video);
            if (!cancelled) {
              const first = hits.find((h) => h.rawValue && h.rawValue.trim() && h.boundingBox);
              if (first?.boundingBox && first.rawValue) {
                const mapped = mapVideoRectToContainer(video, viewfinderRef.current, first.boundingBox);
                if (mapped) {
                  setTrackedBox({ ...mapped, value: toEnglishDigits(first.rawValue).trim() });
                }
                handleDecoded(first.rawValue);
              } else if (!lockedCode) {
                setTrackedBox(null);
              }
            }
          } catch {
            // Silently ignore single-frame detector errors
          }
        }
      }
      if (!cancelled) {
        timerId = window.setTimeout(tick, 85);
      }
    };

    timerId = window.setTimeout(tick, 100);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isScanning, handleDecoded, lockedCode]);

  useEffect(() => {
    return () => {
      if (lockedTimerRef.current !== null) {
        window.clearTimeout(lockedTimerRef.current);
      }
      stopScanner();
    };
  }, [stopScanner]);

  const handleToggleCamera = () => {
    if (isScanning) {
      stopScanner();
    } else {
      startScanner(facingMode);
    }
  };

  const handleSwitchCamera = () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    if (isScanning) {
      startScanner(nextMode);
    }
  };

  const handleToggleTorch = async () => {
    const instance = scannerRef.current;
    if (!instance || !torchSupported) return;
    try {
      const next = !torchOn;
      await instance.applyVideoConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = toEnglishDigits(manualCode).trim();
    if (!cleaned) return;
    onBarcodeDetected(cleaned);
    setManualCode('');
  };

  const showFeedbackBanner =
    lastScanFeedback && Date.now() - lastScanFeedback.timestamp < 3000;

  return (
    <div className="flex flex-col gap-5 h-full">
      {/* Camera Stage Card */}
      <div className="store-card rounded-3xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[#14211C]">
              {scanMode === 'express' ? 'اسکن و تشخیص فوری کالا' : 'اسکن دو مرحله‌ای هوشمند'}
            </h2>
            <p className="text-xs sm:text-sm text-[#5B645E] mt-0.5">
              {scanMode === 'express'
                ? 'بارکد را بگیرید تا کالا فوراً شناسایی و بدون توقف به سبد اضافه شود'
                : 'مرحله ۱: اسکن بارکد · مرحله ۲: تطبیق خودکار تصویر با دوربین'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleSound}
              title={soundEnabled ? 'قطع صدای اسکن' : 'فعال کردن صدای اسکن'}
              aria-label={soundEnabled ? 'قطع صدای اسکن' : 'فعال کردن صدای اسکن'}
              className="min-h-[40px] min-w-[40px] rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] flex items-center justify-center text-[#2E3C36] hover:border-[#0B5D47] hover:text-[#0B5D47] transition-colors cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            {isScanning && (
              <>
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  title="تعویض دوربین"
                  aria-label="تعویض دوربین"
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] flex items-center justify-center text-[#2E3C36] hover:border-[#0B5D47] hover:text-[#0B5D47] transition-colors cursor-pointer"
                >
                  <SwitchCamera className="w-4 h-4" />
                </button>
                {torchSupported && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    title={torchOn ? 'خاموش کردن چراغ‌قوه' : 'روشن کردن چراغ‌قوه'}
                    aria-label={torchOn ? 'خاموش کردن چراغ‌قوه' : 'روشن کردن چراغ‌قوه'}
                    className={`min-h-[40px] min-w-[40px] rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                      torchOn
                        ? 'bg-[#C8821D] border-[#C8821D] text-white'
                        : 'bg-[#FAF7F2] border-[#E6DFD3] text-[#2E3C36] hover:border-[#0B5D47]'
                    }`}
                  >
                    {torchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Scan Mode Toggle: Express Instant Recognition vs Camera Anti-Fraud Verify */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3]">
          <button
            type="button"
            onClick={() => onScanModeChange('express')}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              scanMode === 'express'
                ? 'bg-[#0B5D47] text-white shadow-sm'
                : 'text-[#5B645E] hover:text-[#14211C]'
            }`}
          >
            <Zap className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">اسکن و تشخیص سریع</span>
          </button>
          <button
            type="button"
            onClick={() => onScanModeChange('verify')}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              scanMode === 'verify'
                ? 'bg-[#24515b] text-white shadow-sm'
                : 'text-[#5B645E] hover:text-[#14211C]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">تطبیق دوربین (ضدتقلب)</span>
          </button>
        </div>

        {/* Optical Dark Viewfinder Viewport */}
        <div
          ref={viewfinderRef}
          className="relative isolate w-full aspect-[4/3] sm:aspect-[16/9] min-h-[260px] scanner-idle-surface rounded-2xl border-2 border-[#0B5D47]/25 ring-1 ring-black/5 overflow-hidden shadow-lg"
        >
          {/* Mounted html5-qrcode container (pinned to fill viewport seamlessly) */}
          <div
            id={READER_ELEMENT_ID}
            className={`absolute inset-0 w-full h-full z-0 transition-opacity duration-200 ${
              isScanning ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          />

          {/* Clean Idle State (before camera opens — no fake dashed box around text) */}
          {!isScanning && !isStarting && (
            <div className="absolute inset-0 z-10 scanner-grid-pattern flex flex-col items-center justify-center p-5 text-center gap-4">
              <div className="w-14 h-14 rounded-2xl border border-white/15 bg-white/10 flex items-center justify-center text-[#F4CA7B]">
                <Camera className="w-7 h-7" strokeWidth={1.7} />
              </div>
              <div className="max-w-xs">
                <p className="text-white text-sm sm:text-base font-bold">
                  {cameraError ? 'عدم دسترسی به دوربین' : 'دوربین را برای اسکن بارکد روشن کنید'}
                </p>
                <p className="text-white/75 text-xs mt-1 leading-relaxed">
                  {cameraError ??
                    'پس از باز شدن دوربین، بارکد کالا را داخل کادر مستطیلی وسط تصویر قرار دهید.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => startScanner(facingMode)}
                  disabled={isStarting}
                  className="btn-store-primary min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  <span>{isStarting ? 'در حال اتصال...' : 'فعال‌سازی دوربین'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Active Camera Barcode-Finder Box (forced above live video layer on all browsers) */}
          {(isScanning || isStarting) && (
            <div
              className="pointer-events-none absolute inset-0 z-20 flex flex-col"
              style={{ transform: 'translateZ(0)' }}
            >
              {/* Top dark shutter with live status badge right above the box */}
              <div
                className="flex-1 flex items-end justify-center pb-2.5 px-3"
                style={{ backgroundColor: 'rgba(6, 19, 15, 0.56)' }}
              >
                <span
                  className={`text-[11px] sm:text-xs font-bold px-3 py-1 rounded-lg border transition-colors ${
                    lockedCode
                      ? 'bg-[#0B5D47] border-emerald-300/70 text-white'
                      : 'bg-[#091812]/90 border-[#F4CA7B]/50 text-[#F4CA7B]'
                  }`}
                >
                  {isStarting && !isScanning
                    ? 'در حال باز کردن دوربین...'
                    : lockedCode
                      ? `بارکد پیدا شد: ${lockedCode}`
                      : 'در حال جستجوی بارکد...'}
                </span>
              </div>

              {/* Middle row: side shutters | crisp transparent barcode finder box */}
              <div className="flex items-stretch shrink-0" style={{ height: scanBoxSize.height }}>
                <div className="flex-1" style={{ backgroundColor: 'rgba(6, 19, 15, 0.56)' }} />

                <div
                  className={`relative shrink-0 overflow-hidden animate-pop-in transition-all duration-200 ${
                    lockedCode
                      ? 'border-2 border-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.6)]'
                      : 'border-2 border-white/85'
                  }`}
                  style={{ width: scanBoxSize.width, height: scanBoxSize.height }}
                >
                  {/* Thick corner brackets */}
                  <span
                    className={`absolute top-0 right-0 w-8 h-8 border-t-[4px] border-r-[4px] transition-colors ${
                      lockedCode ? 'border-emerald-300' : 'border-[#F4CA7B]'
                    }`}
                  />
                  <span
                    className={`absolute top-0 left-0 w-8 h-8 border-t-[4px] border-l-[4px] transition-colors ${
                      lockedCode ? 'border-emerald-300' : 'border-[#F4CA7B]'
                    }`}
                  />
                  <span
                    className={`absolute bottom-0 right-0 w-8 h-8 border-b-[4px] border-r-[4px] transition-colors ${
                      lockedCode ? 'border-emerald-300' : 'border-[#F4CA7B]'
                    }`}
                  />
                  <span
                    className={`absolute bottom-0 left-0 w-8 h-8 border-b-[4px] border-l-[4px] transition-colors ${
                      lockedCode ? 'border-emerald-300' : 'border-[#F4CA7B]'
                    }`}
                  />

                  {/* Subtle horizontal center crosshair ticks for barcode alignment */}
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 w-2.5 h-[1.5px] bg-white/55" />
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 w-2.5 h-[1.5px] bg-white/55" />

                  {/* Animated laser beam sweeping strictly inside the barcode box */}
                  {!lockedCode && (
                    <div className="absolute inset-x-3 h-[2.5px] rounded-full bg-gradient-to-l from-transparent via-emerald-300 to-transparent shadow-[0_0_16px_rgba(52,211,153,0.95)] animate-scan-line" />
                  )}
                </div>

                <div className="flex-1" style={{ backgroundColor: 'rgba(6, 19, 15, 0.56)' }} />
              </div>

              {/* Bottom dark shutter with concise placement instruction */}
              <div
                className="flex-1 flex items-start justify-center pt-2.5 px-3"
                style={{ backgroundColor: 'rgba(6, 19, 15, 0.56)' }}
              >
                <span className="text-[11px] sm:text-xs font-medium text-white/95 bg-[#091812]/85 border border-white/15 px-3 py-1 rounded-lg">
                  بارکد کالا را داخل این کادر بگیرید
                </span>
              </div>

              {/* Dynamic real-time tracking box snapping onto detected barcode position */}
              {trackedBox && (
                <div
                  className="absolute border-[3px] border-emerald-400 rounded-md shadow-[0_0_22px_rgba(52,211,153,0.85)] transition-all duration-100"
                  style={{
                    left: trackedBox.left,
                    top: trackedBox.top,
                    width: trackedBox.width,
                    height: trackedBox.height,
                  }}
                >
                  <span
                    dir="ltr"
                    className="absolute -top-6 right-0 bg-[#0B5D47] text-white text-[10px] font-mono font-bold px-2 py-0.5 rounded shadow border border-emerald-300/60 whitespace-nowrap"
                  >
                    {trackedBox.value}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Brief Optical Flash on Successful Scan */}
          {showFeedbackBanner && lastScanFeedback && lastScanFeedback.found && (
            <div
              key={lastScanFeedback.timestamp}
              className="pointer-events-none absolute inset-0 z-30 bg-emerald-400/35 animate-scan-flash"
              aria-hidden="true"
            />
          )}

          {/* Instant Scan Confirmation Toast Inside Viewfinder */}
          {showFeedbackBanner && lastScanFeedback && (
            <div
              key={`toast-${lastScanFeedback.timestamp}`}
              className={`absolute top-3 inset-x-3 sm:inset-x-4 z-30 px-3.5 py-2.5 rounded-xl flex items-center gap-2.5 text-sm font-medium backdrop-blur-md animate-pop-in border ${
                lastScanFeedback.found
                  ? 'bg-[#0B5D47]/95 border-emerald-300/30 text-white'
                  : 'bg-[#B45309]/95 border-amber-200/30 text-white'
              }`}
            >
              {lastScanFeedback.found ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 text-[#F4CA7B]" />
              ) : (
                <AlertCircle className="w-5 h-5 shrink-0" />
              )}
              <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                <span className="truncate">
                  {lastScanFeedback.found
                    ? `افزوده شد: ${lastScanFeedback.name}`
                    : `${lastScanFeedback.name} (${lastScanFeedback.barcode})`}
                </span>
                {lastScanFeedback.found && lastScanFeedback.price !== undefined && (
                  <span className="text-xs whitespace-nowrap opacity-95 tabular-nums font-semibold">
                    {formatToman(lastScanFeedback.price)}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Camera Action Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {isScanning ? (
            <button
              type="button"
              onClick={handleToggleCamera}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[#E6DFD3] text-[#B91C1C] hover:bg-red-50 text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <CameraOff className="w-4 h-4" />
              <span>توقف دوربین</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleToggleCamera}
              disabled={isStarting}
              className="btn-store-primary min-h-[44px] px-5 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-4 h-4" />
              <span>{isStarting ? 'در حال فعال‌سازی...' : 'روشن کردن دوربین'}</span>
            </button>
          )}
          <span className="text-xs text-[#5B645E]">
            فقط اسکن زنده با دوربین و ورود بارکد
          </span>
        </div>

        {/* Instant Product Recognition Result Card */}
        {lastRecognizedItem && (
          <div
            key={lastRecognizedItem.timestamp}
            className="rounded-2xl bg-[#0B5D47]/[0.06] border border-[#0B5D47]/20 p-3 flex items-center justify-between gap-3 animate-pop-in"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <CategoryThumb
                category={lastRecognizedItem.product.category}
                barcode={lastRecognizedItem.product.barcode}
                productName={lastRecognizedItem.product.name}
                alt={lastRecognizedItem.product.name}
                className="w-12 h-12 rounded-xl shrink-0 ring-1 ring-black/5"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0B5D47]">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>تشخیص سریع کالا انجام و به سبد اضافه شد</span>
                </div>
                <p className="text-sm font-extrabold text-[#14211C] truncate mt-0.5">
                  {lastRecognizedItem.product.name}
                </p>
                <p className="text-[11px] text-[#5B645E] truncate tabular-nums">
                  {lastRecognizedItem.product.brand} · {lastRecognizedItem.product.category} ·{' '}
                  <span className="font-bold text-[#0B5D47]">
                    {formatToman(lastRecognizedItem.product.price)}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onQuickSelectProduct(lastRecognizedItem.product.barcode)}
                className="min-h-[36px] px-2.5 rounded-xl bg-[#0B5D47] hover:bg-[#094C3A] text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                title="افزودن یک عدد دیگر"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>۱+</span>
              </button>
              {onRequestVisualVerify && (
                <button
                  type="button"
                  onClick={() => onRequestVisualVerify(lastRecognizedItem.product)}
                  className="min-h-[36px] px-2.5 rounded-xl bg-white border border-[#E6DFD3] hover:border-[#0B5D47] text-[#2E3C36] text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                  title="بررسی تصویری کالا با دوربین"
                >
                  <ScanSearch className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">دوربین</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Manual Barcode Input */}
        <form onSubmit={handleManualSubmit} className="pt-3 border-t border-[#EFEAE0] flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Keyboard className="w-4 h-4 text-[#5B645E] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="ورود دستی بارکد (مثلاً 6260112400105)"
              aria-label="ورود دستی بارکد"
              className="w-full min-h-[46px] pr-10 pl-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD3] focus:border-[#0B5D47] focus:bg-white focus:ring-4 focus:ring-[#0B5D47]/10 focus:outline-none text-sm font-mono text-right placeholder:font-sans placeholder:text-[#7A827C] transition-all"
            />
          </div>
          <button
            type="submit"
            disabled={!manualCode.trim()}
            className="min-h-[46px] px-5 rounded-xl bg-[#24515b] hover:bg-[#22352E] disabled:opacity-40 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            ثبت بارکد
          </button>
        </form>
      </div>

      {/* Quick Suggestions Strip (Mandatory Photo Scan Before Adding to Cart/Payment) */}
      <div className="store-card rounded-3xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <h3 className="text-sm sm:text-base font-bold text-[#14211C]">
            پیشنهادهای سریع برای افزودن به سبد
          </h3>
          <span className="text-xs font-medium text-[#0B5D47]">اسکن عکس کالا برای افزودن</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {sampleProducts.map((product) => (
            <button
              key={product.barcode}
              type="button"
              onClick={() => (onSelectQuickSuggestion ?? onQuickSelectProduct)(product.barcode)}
              className="group store-card-interactive min-h-[72px] text-right p-2.5 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] hover:bg-white flex items-center gap-3 cursor-pointer"
            >
              <CategoryThumb
                category={product.category}
                barcode={product.barcode}
                productName={product.name}
                alt={product.name}
                className="w-16 h-16 rounded-xl shrink-0 shadow-sm ring-1 ring-black/5"
                imgClassName="transition-transform duration-300 group-hover:scale-[1.08]"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#14211C] truncate">
                  {product.name}
                </p>
                <p className="text-xs text-[#5B645E] mt-0.5 tabular-nums truncate">
                  {product.brand} · <span className="font-bold text-[#0B5D47]">{formatToman(product.price)}</span>
                </p>
              </div>
              <span
                title="اسکن عکس کالا با دوربین"
                className="w-8 h-8 rounded-xl bg-white border border-[#E6DFD3] group-hover:bg-[#0B5D47] group-hover:border-[#0B5D47] group-hover:text-white text-[#2E3C36] flex items-center justify-center shrink-0 transition-colors"
              >
                <Camera className="w-4 h-4" />
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
