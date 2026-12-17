"use client";
import { useId } from "react";
import Image from "next/image";
import { useRecoverablePhoto } from "@/components/account/useRecoverablePhoto";

export function GafferIcon({ className = "h-5 w-5" }: { className?: string }) {
  const gradient = useId().replace(/:/g, "");
  return <svg role="img" aria-label="Gaffer" viewBox="0 0 32 32" className={className} fill="none">
    <defs>
      <linearGradient id={`${gradient}-blade`} x1="7" y1="4" x2="25" y2="27" gradientUnits="userSpaceOnUse">
        <stop stopColor="#fff0bf" />
        <stop offset=".35" stopColor="#d9aa67" />
        <stop offset=".72" stopColor="#735237" />
        <stop offset="1" stopColor="#f0c77e" />
      </linearGradient>
      <radialGradient id={`${gradient}-core`}>
        <stop stopColor="#08090b" />
        <stop offset="1" stopColor="#211914" />
      </radialGradient>
    </defs>
    <g className="motion-safe:animate-[spin_30s_linear_infinite]" style={{ transformBox: "view-box", transformOrigin: "center" }}>
      <circle cx="16" cy="16" r="13.6" fill="#171513" stroke="#e7bd7b" strokeOpacity=".6" strokeWidth=".65" />
      {Array.from({ length: 6 }, (_, index) => <path key={index} transform={`rotate(${index * 60} 16 16)`} d="M15.5 2.9c5.8-.2 10.2 3.2 12 8.5l-9.2 5.2-5.2-6.4-4.2-5.1c1.9-1.3 4.1-2 6.6-2.2Z" fill={`url(#${gradient}-blade)`} stroke="#38291c" strokeOpacity=".9" strokeWidth=".62" />)}
    </g>
    <g className="motion-safe:animate-[spin_23s_linear_infinite_reverse]" style={{ transformBox: "view-box", transformOrigin: "center" }}>
      <circle cx="16" cy="16" r="14.6" stroke="#f3c878" strokeOpacity=".25" strokeWidth=".45" />
      <path d="M3.3 18.2a13 13 0 0 1 9.4-14.5M28.5 13a13 13 0 0 1-9.6 15.2" stroke="#ffdfa0" strokeOpacity=".8" strokeWidth=".65" strokeLinecap="round" />
      <circle cx="12.7" cy="3.8" r=".7" fill="#ffe1a3" />
      <circle cx="28.4" cy="13.2" r=".6" fill="#ffe1a3" />
    </g>
    <circle cx="16" cy="16" r="4.6" fill={`url(#${gradient}-core)`} stroke="#e6b96f" strokeOpacity=".65" strokeWidth=".55" />
  </svg>;
}

export function ChatAvatar({ sender, name, photo, className = "" }: { sender: string; name?: string | null; photo?: string | null; className?: string }) {
  const base = `flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-xl ${className}`;
  if (sender === "bot") return <span className={`${base} border border-[#e5bf88]/30 bg-[radial-gradient(circle_at_50%_42%,rgba(255,215,154,.16),transparent_58%),linear-gradient(145deg,#2c2925,#111316)] text-[#f0c888] shadow-[inset_0_1px_rgba(255,255,255,.12),0_0_18px_rgba(221,166,100,.12)]`}><GafferIcon className="h-7 w-7 drop-shadow-[0_0_6px_rgba(255,205,119,.44)]" /></span>;
  if (sender === "owner") return <span className={`${base} bg-white/10`}>
    <Image src="/db-cinema-aperture-blue.png" alt="DB Cinema team" width={32} height={32} className="h-full w-full object-contain" />
  </span>;
  if (sender === "system") return <span className={`${base} border border-sky-200/20 bg-sky-300/10 text-sky-200`} aria-label="Automatic rental update"><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4m8-4v4M4 10h16m-10 4 2 2 4-4"/></svg></span>;
  return <span className={`${base} rounded-full bg-violet-300/15 text-xs font-semibold text-violet-200`}>
    <RenterPhoto key={photo ?? ""} photo={photo} name={name} />
  </span>;
}

function RenterPhoto({ photo, name }: { photo?: string | null; name?: string | null }) {
  const { imageRef, loaded, failed, onLoad, onError } = useRecoverablePhoto(photo);
  return (
    <span className="relative grid h-full w-full place-items-center">
      {!loaded && <span aria-hidden={!!photo && !failed}>{name?.trim()[0]?.toUpperCase() ?? "R"}</span>}
      {photo && !failed && <img ref={imageRef} src={photo} alt={name ?? "Renter"} loading="lazy" decoding="async" referrerPolicy="no-referrer" onLoad={onLoad} onError={onError} className="absolute inset-0 h-full w-full object-cover" style={{ opacity: loaded ? 1 : 0 }} />}
    </span>
  );
}
