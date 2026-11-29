"use client";
import Image from "next/image";
import { useState } from "react";
import { useRecoverablePhoto } from "@/components/account/useRecoverablePhoto";

export function GafferIcon({ className = "h-5 w-5" }: { className?: string }) {
  return <svg role="img" aria-label="Gaffer" viewBox="0 0 32 32" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 17v-3a10 10 0 0120 0v3M9 12h14M12 8l2 4m4-4l-2 4"/>
    <rect x="4" y="16" width="5" height="9" rx="2"/><rect x="23" y="16" width="5" height="9" rx="2"/>
    <path d="M23 25c0 3-3 3-6 3M13 20h6"/><circle cx="12" cy="16" r=".8"/><circle cx="20" cy="16" r=".8"/>
  </svg>;
}

export function ChatAvatar({ sender, name, photo, className = "" }: { sender: string; name?: string | null; photo?: string | null; className?: string }) {
  const base = `flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-xl ${className}`;
  if (sender === "bot") return <span className={`${base} bg-emerald-300/15 text-emerald-200`}><GafferIcon /></span>;
  if (sender === "owner") return <span className={`${base} bg-white/10`}>
    <Image src="/db-cinema-aperture-blue.png" alt="DB Cinema team" width={32} height={32} className="h-full w-full object-contain" />
  </span>;
  if (sender === "system") return <span className={`${base} border border-sky-200/20 bg-sky-300/10 text-sky-200`} aria-label="Automatic rental update"><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4m8-4v4M4 10h16m-10 4 2 2 4-4"/></svg></span>;
  return <span className={`${base} rounded-full bg-violet-300/15 text-xs font-semibold text-violet-200`}>
    <RenterPhoto key={photo ?? ""} photo={photo} name={name} />
  </span>;
}

function RenterPhoto({ photo, name }: { photo?: string | null; name?: string | null }) {
  const { failed, onError } = useRecoverablePhoto(photo);
  const [loaded, setLoaded] = useState(false);
  return (
    <span className="relative grid h-full w-full place-items-center">
      {!loaded && <span aria-hidden={!!photo && !failed}>{name?.trim()[0]?.toUpperCase() ?? "R"}</span>}
      {photo && !failed && <img src={photo} alt={name ?? "Renter"} loading="lazy" decoding="async" referrerPolicy="no-referrer" onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); onError(); }} className="absolute inset-0 h-full w-full object-cover" style={{ opacity: loaded ? 1 : 0 }} />}
    </span>
  );
}
