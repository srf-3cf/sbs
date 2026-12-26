import type { ItemVerifyResult, Product } from '../types/store';

const MAX_IMAGE_DIM = 768;
const JPEG_QUALITY = 0.82;
const VERIFY_TIMEOUT_MS = 35_000;

function drawScaledToJpeg(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number
): string {
  const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(srcWidth, srcHeight, 1));
  const targetW = Math.max(1, Math.round(srcWidth * scale));
  const targetH = Math.max(1, Math.round(srcHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('مرورگر امکان آماده‌سازی تصویر را ندارد.');
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}

export function captureVideoElementFrame(video: HTMLVideoElement): string | null {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  return drawScaledToJpeg(video, video.videoWidth, video.videoHeight);
}

export async function fileToOptimizedDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('خواندن فایل تصویر ناموفق بود.'));
      el.src = objectUrl;
    });
    return drawScaledToJpeg(img, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function assetUrlToDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('بارگذاری تصویر نمونه کالا ناموفق بود.');
  }
  const blob = await res.blob();
  const file = new File([blob], 'sample.jpg', { type: blob.type || 'image/jpeg' });
  return fileToOptimizedDataUrl(file);
}

export interface VerifyItemResponse {
  ok: boolean;
  result?: ItemVerifyResult;
  error?: string;
}

export async function verifyScannedItem(params: {
  imageDataUrl: string;
  product: Product;
  authToken: string;
}): Promise<VerifyItemResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);

  try {
    const response = await fetch('/api/verify-item', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.authToken}`,
      },
      body: JSON.stringify({
        imageDataUrl: params.imageDataUrl,
        product: {
          barcode: params.product.barcode,
          name: params.product.name,
          brand: params.product.brand,
          category: params.product.category,
          unit: params.product.unit,
        },
      }),
      signal: controller.signal,
    });

    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: ItemVerifyResult;
      error?: string;
    };

    if (!response.ok || !data.ok || !data.result) {
      return {
        ok: false,
        error: data.error || 'تطبیق تصویری کالا با خطا مواجه شد. دوباره تلاش کنید.',
      };
    }

    return { ok: true, result: data.result };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        error: 'پاسخ سرویس تشخیص تصویر طولانی شد. لطفاً دوباره امتحان کنید.',
      };
    }
    return {
      ok: false,
      error: 'ارتباط با سرور تشخیص تصویر برقرار نشد. اینترنت را بررسی کنید.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
