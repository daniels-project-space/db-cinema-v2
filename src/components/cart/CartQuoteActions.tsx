"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import type { CartItem } from "./CartProvider";
import { rentalTitle } from "@/lib/rentalPresentation";
import { toLondonDayKey } from "../../../shared/londonTime";
import { newBasketShareKey, shareLinkLines } from "@/lib/basketShareLink";
import { buildQuotePdf } from "@/lib/quotePdf";
import { withActionDeadline } from "@/lib/withActionDeadline";

type CopyState = { kind: "idle" | "working" | "copied" } | { kind: "manual"; url: string } | { kind: "error"; message: string };

/** Copy the live basket as a /cart/quote link, or save it as a branded PDF estimate. */
export function CartQuoteActions({ items, lineTotals, subtotal, inline = false }: { items: CartItem[]; lineTotals: number[]; subtotal: number; inline?: boolean }) {
  const createLink = useMutation(api.checkoutCartData.createLink);
  const [copy, setCopy] = useState<CopyState>({ kind: "idle" });
  const saved = useRef(new Map<string, string>());
  const lines = shareLinkLines(items);
  const fingerprint = JSON.stringify(lines);
  useEffect(() => setCopy({ kind: "idle" }), [fingerprint]);

  async function linkFor(): Promise<string> {
    if (!lines) throw Error("Give each copy of an item the same dates to share this basket.");
    const known = saved.current.get(fingerprint);
    if (known) return known;
    const { shareKey } = await withActionDeadline(
      createLink({ shareKey: newBasketShareKey(), lines: lines.map((line) => ({ ...line, listingId: line.listingId as Id<"listings"> })) }),
      "Couldn’t confirm the basket link. Try again.",
    );
    const url = `${window.location.origin}/cart/quote/${shareKey}`;
    saved.current.set(fingerprint, url);
    return url;
  }

  async function copyLink() {
    if (copy.kind === "working") return;
    setCopy({ kind: "working" });
    const pending = linkFor();
    try {
      // Safari only allows a clipboard write started inside the tap, so hand it the pending link.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": pending.then((url) => new Blob([url], { type: "text/plain" })) })]);
      } else {
        await navigator.clipboard.writeText(await pending);
      }
      setCopy({ kind: "copied" });
    } catch {
      try {
        setCopy({ kind: "manual", url: await pending });
      } catch (error) {
        setCopy({ kind: "error", message: error instanceof Error ? error.message : "Couldn’t create the basket link." });
      }
    }
  }

  function downloadPdf() {
    const quoteDate = toLondonDayKey(Date.now());
    const pdf = buildQuotePdf({
      quoteDate,
      subtotal,
      lines: items.map((item, index) => {
        const total = lineTotals[index] ?? item.total;
        return { title: rentalTitle(item.title), start: item.start, end: item.end, days: item.days, perDay: item.days > 0 ? Math.round((total / item.days) * 100) / 100 : item.perDay, total };
      }),
    });
    const url = URL.createObjectURL(new Blob([pdf.buffer as ArrayBuffer], { type: "application/pdf" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `DB-Cinema-Rentals-quote-${quoteDate}.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (!items.length) return null;
  return (
    <section aria-label="Share or save this quote" data-testid="cart-quote-actions" className={inline ? "mt-4 border-t border-white/[0.07] pt-4" : "mt-6 rounded-2xl border border-accent-400/15 bg-[#0b0b0d]/80 p-4 sm:p-5"}>
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="mr-auto min-w-0">
          <h2 className="text-sm font-medium text-white/90">Share this kit</h2>
          <p className="mt-0.5 text-xs text-white/45">Send producers and crew a live basket, or save a quote PDF.</p>
        </div>
        <button type="button" data-testid="copy-basket-link" onClick={() => void copyLink()} disabled={copy.kind === "working"}
          className="min-h-11 rounded-full border border-accent-400/40 bg-accent-500/15 px-4 text-xs font-semibold text-accent-100 transition hover:bg-accent-500/25 disabled:opacity-60">
          {copy.kind === "working" ? "Creating link…" : copy.kind === "copied" ? "Link copied!" : "Copy shareable basket link"}
        </button>
        <button type="button" data-testid="download-quote-pdf" onClick={downloadPdf}
          className="min-h-11 rounded-full border border-white/10 bg-white/[0.04] px-4 text-xs font-semibold text-white/80 transition hover:border-accent-400/40 hover:text-white">
          Download PDF quote
        </button>
      </div>
      <div role="status" aria-live="polite" className="mt-2 text-xs">
        {copy.kind === "copied" && <span className="text-emerald-300">Link copied! Anyone with it can open this kit for 7 days.</span>}
        {copy.kind === "manual" && <label className="block text-white/55">Copy this link<input readOnly value={copy.url} onFocus={(event) => event.currentTarget.select()} className="input mt-1 w-full text-xs" /></label>}
        {copy.kind === "error" && <span role="alert" className="text-amber-200">{copy.message}</span>}
      </div>
    </section>
  );
}
