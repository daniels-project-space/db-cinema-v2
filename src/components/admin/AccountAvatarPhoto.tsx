"use client";

import { type ReactNode } from "react";
import { useRecoverablePhoto } from "@/components/account/useRecoverablePhoto";

export function AccountAvatarPhoto({
  src,
  name,
  imageClassName,
  fallbackClassName,
  children,
}: {
  src?: string | null;
  name: string;
  imageClassName: string;
  fallbackClassName: string;
  children?: ReactNode;
}) {
  const photo = useRecoverablePhoto(src);
  return (
    <span className="relative grid h-full w-full place-items-center overflow-hidden">
      {(!src || photo.failed || !photo.loaded) && (
        <span className={fallbackClassName}>
          {children ?? name.trim().slice(0, 1).toUpperCase()}
        </span>
      )}
      {src && !photo.failed && (
        <img
          ref={photo.imageRef}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={`${imageClassName} absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 transition-opacity duration-200 ${photo.loaded ? "opacity-100" : "opacity-0"}`}
          onLoad={photo.onLoad}
          onError={photo.onError}
        />
      )}
    </span>
  );
}
