"use client";

import { useId } from "react";

export function ChatAperture() {
  const id = useId().replace(/:/g, "");
  return <div aria-hidden="true" className="relative mx-auto grid h-24 w-24 place-items-center sm:h-28 sm:w-28">
    <span className="absolute inset-1 rounded-full bg-[radial-gradient(circle,rgba(235,177,91,.2),transparent_68%)] blur-xl" />
    <span data-testid="chat-aperture-orbit" className="absolute inset-0 rounded-full border border-transparent border-t-[#ffe1a2]/90 border-r-[#e6aa5d]/50 shadow-[0_-2px_12px_-4px_rgba(255,205,119,.8)] motion-safe:animate-[spin_18s_linear_infinite_reverse]" />
    <span className="absolute left-1 top-8 h-0.5 w-0.5 rounded-full bg-amber-100 shadow-[0_0_8px_2px_rgba(255,200,112,.65)]" />
    <span className="absolute right-2 top-4 h-1 w-1 rounded-full bg-amber-100 shadow-[0_0_12px_3px_rgba(255,200,112,.65)]" />
    <span className="absolute bottom-3 right-4 h-0.5 w-0.5 rounded-full bg-amber-200 shadow-[0_0_8px_2px_rgba(255,200,112,.5)]" />
    <svg viewBox="0 0 100 100" className="relative h-20 w-20 drop-shadow-[0_0_15px_rgba(231,172,87,.25)] motion-safe:animate-[spin_30s_linear_infinite] sm:h-24 sm:w-24">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff0bf"/><stop offset=".2" stopColor="#dbab69"/><stop offset=".46" stopColor="#705035"/><stop offset=".72" stopColor="#241c19"/><stop offset="1" stopColor="#d9a55f"/></linearGradient><radialGradient id={`${id}core`}><stop stopColor="#08090b"/><stop offset="1" stopColor="#211914"/></radialGradient></defs>
      <circle cx="50" cy="50" r="40" fill="#171513" stroke="#d3a363" strokeOpacity=".65" strokeWidth=".8" />
      {Array.from({ length: 6 }, (_, index) => <path key={index} transform={`rotate(${index * 60} 50 50)`} d="M49 10C64 10 77 18 84 31L65 45 47 33 35 14C39 12 44 10 49 10Z" fill={`url(#${id})`} stroke="#e4bd80" strokeOpacity=".55" strokeWidth=".6" />)}
      <path d="M42 35h16l8 15-8 15H42l-8-15Z" fill={`url(#${id}core)`} stroke="#d8a85f" strokeOpacity=".5" strokeWidth=".7" />
    </svg>
  </div>;
}
