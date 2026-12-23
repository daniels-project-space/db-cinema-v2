"use client";

import { useEffect, useState } from "react";

export function CheckoutPhotoPreview({ photo, onRemove }: { photo: File; onRemove: () => void }) {
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(photo);
    setPreview({ file: photo, url });
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  return <div data-testid="checkout-photo-preview" className="mt-2 flex min-w-0 items-center gap-3 rounded-xl border border-white/15 bg-white/[.035] p-2.5">
    {preview?.file === photo && <img src={preview.url} alt="Selected profile photo" className="size-12 shrink-0 rounded-lg object-cover" />}
    <span role="status" className="min-w-0 flex-1 text-xs font-medium text-emerald-200">Photo ready</span>
    <button type="button" className="min-h-11 rounded-lg px-3 text-xs font-medium text-white/75 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={onRemove}>Remove photo</button>
  </div>;
}
