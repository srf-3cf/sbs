import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import type { ProductCategory } from '../types/store';
import { getProductVisual, subscribeStoreVisuals } from '../utils/storeVisuals';

interface CategoryThumbProps {
  category: ProductCategory;
  alt: string;
  barcode?: string;
  productName?: string;
  className?: string;
  imgClassName?: string;
}

export default function CategoryThumb({
  category,
  alt,
  barcode,
  productName,
  className = '',
  imgClassName = '',
}: CategoryThumbProps) {
  const [failed, setFailed] = useState(false);
  const [, setVisualTick] = useState(0);

  useEffect(() => {
    return subscribeStoreVisuals(() => {
      setVisualTick((t) => t + 1);
    });
  }, []);

  const visual = getProductVisual(category, barcode, productName ?? alt);

  useEffect(() => {
    setFailed(false);
  }, [visual.image]);

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br ${visual.gradient} ${className}`}
    >
      {!failed ? (
        <img
          src={visual.image}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`w-full h-full object-cover object-center ${imgClassName}`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-[#5B645E]">
          <Package className="w-6 h-6 opacity-70" strokeWidth={1.6} />
          <span className="text-[11px] font-medium">{visual.label}</span>
        </div>
      )}
    </div>
  );
}
