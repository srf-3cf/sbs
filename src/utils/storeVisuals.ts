import type { ProductCategory } from '../types/store';

export const STORE_HERO_IMAGE = '/src/assets/images/store_hero_aisle_1798274891394.jpg';

/**
 * Natural commercial advertising photography mapped directly to each product barcode.
 * Kept client-side so Firestore product document schema remains strictly locked.
 */
export const PRODUCT_IMAGES_BY_BARCODE: Record<string, string> = {
  '6260112400105': '/src/assets/images/prod_milk_kaleh_1798275362522.jpg', // شیر کم‌چرب استریل
  '6260112400211': '/src/assets/images/prod_white_cheese_1798275362057.jpg', // پنیر سفید ایرانی
  '6260145100328': '/src/assets/images/prod_creamy_yogurt_1798275362201.jpg', // ماست سون پرچرب
  '6260251000180': '/src/assets/images/prod_mineral_water_1798275363388.jpg', // آب معدنی طبیعی
  '6260251000425': '/src/assets/images/prod_cola_soda_1798275363779.jpg', // نوشابه گازدار مشکی
  '6260338200159': '/src/assets/images/prod_orange_juice_1798275364853.jpg', // آبمیوه پرتقال طبیعی
};

const PRODUCT_KEYWORD_IMAGES: Array<{ keywords: string[]; image: string }> = [
  { keywords: ['شیر'], image: PRODUCT_IMAGES_BY_BARCODE['6260112400105'] },
  { keywords: ['پنیر'], image: PRODUCT_IMAGES_BY_BARCODE['6260112400211'] },
  { keywords: ['ماست'], image: PRODUCT_IMAGES_BY_BARCODE['6260145100328'] },
  { keywords: ['آب معدنی', 'آب آشامیدنی'], image: PRODUCT_IMAGES_BY_BARCODE['6260251000180'] },
  { keywords: ['نوشابه', 'کولا'], image: PRODUCT_IMAGES_BY_BARCODE['6260251000425'] },
  { keywords: ['آبمیوه', 'پرتقال'], image: PRODUCT_IMAGES_BY_BARCODE['6260338200159'] },
];

export const CATEGORY_VISUALS: Record<
  ProductCategory,
  {
    image: string;
    gradient: string;
    tint: string;
    label: string;
  }
> = {
  'لبنیات': {
    image: '/src/assets/images/cat_dairy_breakfast_1798274892692.jpg',
    gradient: 'from-[#F1EBE0] to-[#E5DAC8]',
    tint: '#0B5D47',
    label: 'لبنیات تازه',
  },
  'نان و صبحانه': {
    image: '/src/assets/images/cat_dairy_breakfast_1798274892692.jpg',
    gradient: 'from-[#F5EBDC] to-[#E7D5B8]',
    tint: '#A66A14',
    label: 'نان و صبحانه',
  },
  'نوشیدنی': {
    image: '/src/assets/images/cat_beverages_fresh_1798274892548.jpg',
    gradient: 'from-[#F3ECDF] to-[#DFD5C2]',
    tint: '#B97014',
    label: 'نوشیدنی خنک',
  },
  'خواربار': {
    image: '/src/assets/images/cat_pantry_staples_1798274892981.jpg',
    gradient: 'from-[#EFE8DC] to-[#DDD2BE]',
    tint: '#0B5D47',
    label: 'خواربار اصلی',
  },
  'تنقلات': {
    image: '/src/assets/images/cat_snacks_choco_1798274894207.jpg',
    gradient: 'from-[#ECE4D9] to-[#D8CBB9]',
    tint: '#734B2E',
    label: 'تنقلات و شیرینی',
  },
  'بهداشتی': {
    image: '/src/assets/images/cat_home_care_1798274893961.jpg',
    gradient: 'from-[#EFF0EB] to-[#DCE2DD]',
    tint: '#0B5D47',
    label: 'شوینده و بهداشتی',
  },
  'سایر': {
    image: STORE_HERO_IMAGE,
    gradient: 'from-[#EDE8DF] to-[#D9D1C3]',
    tint: '#3D5048',
    label: 'سایر کالاها',
  },
};

let dynamicProductImages: Record<string, string> = {};
const visualListeners = new Set<() => void>();

export function setDynamicProductImages(map: Record<string, string>): void {
  dynamicProductImages = { ...map };
  visualListeners.forEach((cb) => cb());
}

export function mergeDynamicProductImage(barcode: string, imageUrl: string): void {
  if (!barcode || !imageUrl) return;
  dynamicProductImages = { ...dynamicProductImages, [barcode]: imageUrl };
  visualListeners.forEach((cb) => cb());
}

export function getDynamicProductImages(): Record<string, string> {
  return dynamicProductImages;
}

export function subscribeStoreVisuals(cb: () => void): () => void {
  visualListeners.add(cb);
  return () => {
    visualListeners.delete(cb);
  };
}

export function getCategoryVisual(category: ProductCategory) {
  return CATEGORY_VISUALS[category] ?? CATEGORY_VISUALS['سایر'];
}

export function getProductVisual(
  category: ProductCategory,
  barcode?: string,
  productName?: string
) {
  const base = getCategoryVisual(category);

  if (barcode && dynamicProductImages[barcode]) {
    return {
      ...base,
      image: dynamicProductImages[barcode],
      isDedicated: true,
      isAiGenerated: true,
    };
  }

  if (barcode && PRODUCT_IMAGES_BY_BARCODE[barcode]) {
    return {
      ...base,
      image: PRODUCT_IMAGES_BY_BARCODE[barcode],
      isDedicated: true,
      isAiGenerated: false,
    };
  }

  if (productName) {
    const normalized = productName.trim();
    const matched = PRODUCT_KEYWORD_IMAGES.find((entry) =>
      entry.keywords.some((kw) => normalized.includes(kw))
    );
    if (matched) {
      return {
        ...base,
        image: matched.image,
        isDedicated: true,
        isAiGenerated: false,
      };
    }
  }

  return {
    ...base,
    isDedicated: false,
    isAiGenerated: false,
  };
}
