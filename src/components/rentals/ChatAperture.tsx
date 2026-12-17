"use client";

import { useId } from "react";

export function ChatAperture({ compact = false, small = false }: { compact?: boolean; small?: boolean }) {
  const id = useId().replace(/:/g, "");
  return <div aria-hidden="true" className={`relative mx-auto grid place-items-center ${small ? "h-10 w-10" : compact ? "h-16 w-16" : "h-24 w-24 sm:h-28 sm:w-28"}`}>
    <span className="absolute inset-1 rounded-full bg-[radial-gradient(circle,rgba(235,177,91,.24),transparent_68%)] blur-xl" />
    <svg data-testid="chat-aperture-orbit" viewBox="0 0 100 100" className="absolute inset-0 h-full w-full overflow-visible motion-safe:animate-[spin_22s_linear_infinite_reverse]" aria-hidden="true">
      <defs><linearGradient id={`${id}orbit`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff0bf"/><stop offset=".42" stopColor="#e6aa5d"/><stop offset="1" stopColor="#8f6035" stopOpacity=".2"/></linearGradient></defs>
      <path d="M50 3.5A46.5 46.5 0 0 0 3.5 50" fill="none" stroke={`url(#${id}orbit)`} strokeWidth="1.15" strokeLinecap="round" />
      <path d="M50 96.5A46.5 46.5 0 0 0 96.5 50" fill="none" stroke={`url(#${id}orbit)`} strokeWidth="1.15" strokeLinecap="round" />
      <path d="M84 17a46 46 0 0 1 8 10" fill="none" stroke="#ffe2a3" strokeOpacity=".48" strokeWidth=".7" strokeLinecap="round" />
    </svg>
    <span className={`absolute h-0.5 w-0.5 rounded-full bg-amber-100 shadow-[0_0_8px_2px_rgba(255,200,112,.75)] motion-safe:animate-[pulse_3.8s_ease-in-out_infinite] ${small ? "left-0.5 top-3" : compact ? "left-1 top-5" : "left-1 top-8"}`} />
    <span className={`absolute h-1 w-1 rounded-full bg-amber-100 shadow-[0_0_12px_3px_rgba(255,200,112,.8)] motion-safe:animate-[pulse_2.9s_ease-in-out_infinite] ${small ? "right-1 top-1" : compact ? "right-1.5 top-2.5" : "right-2 top-4"}`} />
    <span className={`absolute h-0.5 w-0.5 rounded-full bg-amber-200 shadow-[0_0_8px_2px_rgba(255,200,112,.6)] motion-safe:animate-[pulse_4.4s_ease-in-out_infinite] ${small ? "bottom-1 right-1.5" : compact ? "bottom-2 right-2.5" : "bottom-3 right-4"}`} />
    <span className={`absolute h-0.5 w-0.5 rounded-full bg-amber-100/90 shadow-[0_0_7px_2px_rgba(255,200,112,.65)] motion-safe:animate-[pulse_3.2s_ease-in-out_infinite] ${small ? "bottom-2 left-1" : compact ? "bottom-5 left-2" : "bottom-7 left-2"}`} />
    <svg data-testid="chat-aperture-blades" viewBox="0 0 100 100" className={`relative drop-shadow-[0_0_18px_rgba(231,172,87,.34)] motion-safe:animate-[spin_34s_linear_infinite] ${small ? "h-8 w-8" : compact ? "h-14 w-14" : "h-20 w-20 sm:h-24 sm:w-24"}`}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff3cb"/><stop offset=".16" stopColor="#e5b46d"/><stop offset=".38" stopColor="#8a613c"/><stop offset=".58" stopColor="#34281f"/><stop offset=".82" stopColor="#c08b4c"/><stop offset="1" stopColor="#f3d18e"/></linearGradient>
        <linearGradient id={`${id}edge`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff2ca" stopOpacity=".9"/><stop offset=".45" stopColor="#e5bc7a" stopOpacity=".34"/><stop offset="1" stopColor="#38281a" stopOpacity=".2"/></linearGradient>
        <radialGradient id={`${id}core`}><stop stopColor="#050607"/><stop offset=".76" stopColor="#121211"/><stop offset="1" stopColor="#37271a"/></radialGradient>
      </defs>
      <circle cx="50" cy="50" r="40.5" fill="#171513" stroke="#d3a363" strokeOpacity=".42" strokeWidth=".65" />
      {Array.from({ length: 6 }, (_, index) => <g key={index} transform={`rotate(${index * 60} 50 50)`}>
        <path d="M49 10C64 10 78 19 85 34C71 34 60 41 53 53C48 45 39 39 25 36C30 22 39 13 49 10Z" fill={`url(#${id})`} stroke="#f1d49d" strokeOpacity=".46" strokeWidth=".72" />
        <path d="M50 13C62 14 71 20 77 29C66 31 58 37 53 46" fill="none" stroke={`url(#${id}edge)`} strokeWidth="1.05" strokeLinecap="round" opacity=".8" />
      </g>)}
      <path d="M43 34C47 32 53 32 57 34L66 43C68 47 68 53 66 57L57 66C53 68 47 68 43 66L34 57C32 53 32 47 34 43Z" fill={`url(#${id}core)`} stroke="#efc67d" strokeOpacity=".75" strokeWidth=".8" />
      <path d="M43 35C47 33 53 33 57 35" fill="none" stroke="#fff0c1" strokeOpacity=".5" strokeWidth=".65" strokeLinecap="round" />
    </svg>
  </div>;
}
