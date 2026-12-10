import React, { useState } from "react";
import { Backpack, CreditCard, Laptop, ShieldCheck } from "lucide-react";
import type { ItemCategory } from "../lib/types";
import { getCategoryLabel } from "../lib/zones";

interface ItemImageFrameProps {
  imageUrl: string | null;
  hideRawImage: boolean;
  piiDetected: boolean;
  blurBoxCount?: number;
  category: ItemCategory;
  alt: string;
  aspectClass?: string;
}

function CategoryGlyph({ category }: { category: ItemCategory }) {
  if (category === "electronics") return <Laptop className="w-7 h-7 text-slate-500" />;
  if (category === "ids_wallets") return <CreditCard className="w-7 h-7 text-slate-500" />;
  return <Backpack className="w-7 h-7 text-slate-500" />;
}

export function ItemImageFrame({
  imageUrl,
  hideRawImage,
  piiDetected,
  blurBoxCount = 0,
  category,
  alt,
  aspectClass = "aspect-[4/3]",
}: ItemImageFrameProps) {
  const [failed, setFailed] = useState(false);
  const showPrivacyBadge = piiDetected || hideRawImage;

  if (hideRawImage) {
    return (
      <div
        className={`${aspectClass} w-full relative bg-slate-100 border-b border-slate-200 flex flex-col items-center justify-center p-6 text-center`}
      >
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 shadow-xs">
          <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
          <span>Privacy Redacted</span>
        </span>
        <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center mb-3 shadow-xs">
          <ShieldCheck className="w-6 h-6 text-indigo-600" />
        </div>
        <p className="text-sm font-medium text-slate-900">
          Photo withheld for PII protection
        </p>
        <p className="text-xs text-slate-600 mt-1 max-w-xs">
          Sensitive document or card detected ({getCategoryLabel(category)}). Raw image is locked to audit-logged Staff review.
        </p>
      </div>
    );
  }

  if (!imageUrl || failed) {
    return (
      <div
        className={`${aspectClass} w-full relative bg-slate-100 border-b border-slate-200 flex flex-col items-center justify-center p-6 text-center`}
      >
        {showPrivacyBadge && (
          <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 shadow-xs">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
            <span>Privacy Redacted</span>
          </span>
        )}
        <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center mb-2.5 shadow-xs">
          <CategoryGlyph category={category} />
        </div>
        <p className="text-xs font-medium text-slate-700">
          {getCategoryLabel(category)} · No public photo
        </p>
        <p className="text-xs text-slate-500 mt-0.5">
          Matched via cross-modal text &amp; visual caption embeddings
        </p>
      </div>
    );
  }

  return (
    <div
      className={`${aspectClass} w-full relative overflow-hidden bg-slate-100 border-b border-slate-200`}
    >
      <img
        src={imageUrl}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover"
      />
      {showPrivacyBadge && (
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-slate-900/80 backdrop-blur-sm border border-white/15 px-2.5 py-1 text-[11px] font-medium text-white">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>
            Privacy Redacted
            {blurBoxCount > 0 ? ` · ${blurBoxCount}` : ""}
          </span>
        </span>
      )}
    </div>
  );
}
