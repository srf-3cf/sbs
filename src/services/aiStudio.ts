import type {
  AiStoreVisualsPayload,
  BasketStylePreset,
  ManagerBasketItem,
  ManagerBasketShowcase,
  ProductCategory,
} from '../types/store';
import { mergeDynamicProductImage, setDynamicProductImages } from '../utils/storeVisuals';

export interface AiGenerateImageResponse {
  ok: boolean;
  barcode?: string;
  imageUrl?: string;
  promptSummary?: string;
  productImages?: Record<string, string>;
  needsPaidKey?: boolean;
  error?: string;
}

export interface AiBasketShowcaseResponse {
  ok: boolean;
  basket?: ManagerBasketShowcase;
  baskets?: ManagerBasketShowcase[];
  productImages?: Record<string, string>;
  generatedItemCount?: number;
  needsPaidKey?: boolean;
  error?: string;
}

export async function fetchAiStoreVisuals(): Promise<AiStoreVisualsPayload> {
  try {
    const res = await fetch('/api/ai/store-visuals');
    if (!res.ok) {
      return { productImages: {}, baskets: [] };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      productImages?: Record<string, string>;
      baskets?: ManagerBasketShowcase[];
    };
    const productImages =
      data.productImages && typeof data.productImages === 'object' ? data.productImages : {};
    const baskets = Array.isArray(data.baskets) ? data.baskets : [];
    setDynamicProductImages(productImages);
    return { productImages, baskets };
  } catch {
    return { productImages: {}, baskets: [] };
  }
}

export async function generateAiProductImage(params: {
  idToken: string;
  barcode: string;
  name: string;
  brand?: string;
  category?: ProductCategory;
  unit?: string;
  description?: string;
}): Promise<AiGenerateImageResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 55_000);
  try {
    const res = await fetch('/api/ai/product-image', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        barcode: params.barcode,
        name: params.name,
        brand: params.brand,
        category: params.category,
        unit: params.unit,
        description: params.description,
      }),
    });
    const data = (await res.json()) as AiGenerateImageResponse;
    if (res.ok && data.ok) {
      if (data.productImages) {
        setDynamicProductImages(data.productImages);
      } else if (data.imageUrl) {
        mergeDynamicProductImage(params.barcode, data.imageUrl);
      }
    }
    return data;
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'زمان تولید تصویر تمام شد. دوباره امتحان کنید.'
        : 'ارتباط با سرور تولید تصویر برقرار نشد.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function generateAiBasketShowcase(params: {
  idToken: string;
  title: string;
  subtitle?: string;
  stylePreset: BasketStylePreset;
  items: ManagerBasketItem[];
  generateMissingItemPhotos: boolean;
}): Promise<AiBasketShowcaseResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 120_000);
  try {
    const res = await fetch('/api/ai/basket-showcase', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        title: params.title,
        subtitle: params.subtitle,
        stylePreset: params.stylePreset,
        items: params.items,
        generateMissingItemPhotos: params.generateMissingItemPhotos,
      }),
    });
    const data = (await res.json()) as AiBasketShowcaseResponse;
    if (res.ok && data.ok && data.productImages) {
      setDynamicProductImages(data.productImages);
    }
    return data;
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'زمان طراحی سبد تمام شد. با اقلام کمتر دوباره تلاش کنید.'
        : 'ارتباط با سرور طراحی سبد برقرار نشد.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function deleteAiBasketShowcase(params: {
  idToken: string;
  id: string;
}): Promise<{ ok: boolean; baskets?: ManagerBasketShowcase[]; error?: string }> {
  try {
    const res = await fetch(`/api/ai/basket-showcase/${encodeURIComponent(params.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${params.idToken}` },
    });
    return (await res.json()) as {
      ok: boolean;
      baskets?: ManagerBasketShowcase[];
      error?: string;
    };
  } catch {
    return { ok: false, error: 'حذف سبد ناموفق بود.' };
  }
}
