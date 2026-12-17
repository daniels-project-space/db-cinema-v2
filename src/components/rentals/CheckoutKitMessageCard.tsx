"use client";

import type { MouseEventHandler } from "react";
import { SmartImage } from "@/components/SmartImage";
import { rentalTitle } from "@/lib/rentalPresentation";

type KitItem = { title?: string; heroImage?: string; imageSources?: string[] };

export function CheckoutKitMessageCard({ path, items, total, expired, checking, onReply, onOpen }: {
  path: string;
  items: KitItem[];
  total?: unknown;
  expired: boolean;
  checking: boolean;
  onReply?: () => void;
  onOpen?: MouseEventHandler<HTMLAnchorElement>;
}) {
  return (
    <section data-testid="customer-checkout-cart-card" aria-label="Rental kit checkout link" className="mt-3 w-full max-w-xl overflow-hidden rounded-[24px] @container border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(184,126,66,.19),transparent_45%),linear-gradient(145deg,rgba(52,53,56,.95),rgba(22,23,26,.98)_55%)] p-4 shadow-[inset_0_1px_rgba(255,255,255,.12),0_16px_36px_rgba(0,0,0,.25)] backdrop-blur-xl sm:p-5">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#efc993]/80">Your gear selection</p><h4 className="mt-1 text-lg font-semibold tracking-tight text-white">{expired ? "Earlier kit" : "Ready to review"}</h4></div><span className="shrink-0 rounded-full border border-[#ebc58e]/25 bg-[#ebc58e]/[.08] px-2.5 py-1 text-[11px] text-[#f4d8ac]">{items.length} item{items.length === 1 ? "" : "s"}</span></div>
      <div className={`mt-3 grid gap-2 ${items.length === 1 ? "grid-cols-1" : "grid-cols-2 @min-[420px]:grid-cols-4"}`}>{items.slice(0, 4).map((item, index) => <article key={index} className={`${items.length === 1 ? "flex items-center gap-3 p-2" : ""} min-w-0 overflow-hidden rounded-xl border border-white/10 bg-white/[.035] shadow-[inset_0_1px_rgba(255,255,255,.04)]`}>
        <SmartImage fit="contain" src={item.heroImage ?? item.imageSources?.[0]} fallbackSources={item.imageSources} alt={rentalTitle(item.title ?? "Rental listing")} className={`${items.length === 1 ? "h-20 w-24 shrink-0 rounded-lg max-[350px]:h-16 max-[350px]:w-14" : "aspect-[4/3] w-full"} bg-black/20`} />
        <p className={`${items.length === 1 ? "px-1" : "px-2 py-2"} min-w-0 break-words text-xs font-medium leading-snug text-white/85`}>{rentalTitle(item.title ?? "Rental listing")}</p>
      </article>)}</div>
      {items.length > 4 && <p className="mt-2 text-[10px] text-white/45">+{items.length - 4} more listing{items.length - 4 === 1 ? "" : "s"}</p>}
      {expired ? (
        <div data-testid="chat-checkout-cart-expired" className="mt-4 grid gap-2 border-t border-white/15 pt-3">
          <p role="status" className="text-xs text-white/75">Kit link expired. Ask the team for a fresh link.</p>
          {onReply && <button type="button" onClick={onReply} className="min-h-11 rounded-xl border border-amber-100/20 bg-amber-100/[.07] px-3 text-xs font-semibold text-amber-100 hover:bg-amber-100/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Message the team</button>}
        </div>
      ) : checking ? <p role="status" className="mt-3 text-xs text-white/65">Checking kit link…</p> : <>
      <div className="mt-4 grid gap-3 border-t border-white/15 pt-3">{typeof total === "number" && Number.isFinite(total) ? <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-white/70">Indicative gear total <strong className="text-lg font-semibold tabular-nums text-[#ffe1ad]">£{total.toFixed(2)}</strong></p> : <p className="text-xs text-white/70">Add dates for a price</p>}<a data-testid="customer-checkout-cart-link" href={path} onClick={onOpen} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35),0_8px_20px_rgba(201,151,105,.16)] transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]">Review kit &amp; checkout <span aria-hidden="true">↗</span></a></div>
      <p className="mt-3 text-[11px] leading-relaxed text-white/60">Times and delivery are confirmed at checkout. This link does not reserve stock.</p>
      </>}
    </section>
  );
}
