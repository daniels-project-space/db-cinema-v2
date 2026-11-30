"use client";

import { useRef, useState } from "react";

export function HumanHandoffOffer({ onRequest }: { onRequest: () => Promise<void> }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(false), [error, setError] = useState(false);
  async function request() {
    if (pending.current || sent) return;
    pending.current = true; setBusy(true); setError(false);
    try { await onRequest(); setSent(true); }
    catch { setError(true); }
    finally { pending.current = false; setBusy(false); }
  }
  return <div data-testid="human-handoff-offer" aria-busy={busy} className="relative mt-3 min-w-0 overflow-hidden rounded-[20px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.16),transparent_52%),linear-gradient(145deg,rgba(43,44,48,.96),rgba(23,24,27,.97))] p-4 text-xs shadow-[0_16px_36px_rgba(0,0,0,.25),inset_0_1px_rgba(255,255,255,.1)] backdrop-blur-2xl">
    <span aria-hidden="true" className="pointer-events-none absolute -right-5 -top-8 h-20 w-20 rounded-full bg-amber-100/[0.08] blur-2xl" />
    <div className="relative flex items-start gap-3">
      <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-amber-100/25 bg-amber-100/[0.08] text-amber-100 shadow-[0_0_22px_#e6c99520]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h8A2.5 2.5 0 0 1 17 6.5v4a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 2v-2.3A2.5 2.5 0 0 1 4 10.5z"/><path d="M9 16.5A2.5 2.5 0 0 0 11.5 19h4l3 1.5v-2.2a2.5 2.5 0 0 0 1.5-2.3v-2.5"/><path d="M7.5 8h5.5M7.5 10.5h3.5"/></svg></span>
      <div className="min-w-0"><p className="text-base font-semibold leading-snug tracking-tight text-white">Team support</p><p className="mt-1 text-xs leading-relaxed text-white/65">Gaffer pauses when you ask the team, and may return after four hours without a team reply.</p></div>
    </div>
    {sent ? <p role="status" className="relative mt-3 rounded-xl border border-emerald-200/15 bg-emerald-200/[0.06] px-3 py-2 text-emerald-100/85">Request sent. The team can reply here.</p> : <button type="button" onClick={() => void request()} disabled={busy} className="relative mt-4 inline-flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-[#f1d0a5]/25 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 font-semibold text-[#21170e] shadow-[inset_0_1px_rgba(255,255,255,.35)] transition-[filter] hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 motion-reduce:transition-none disabled:opacity-50"><span>{busy ? "Sending request…" : "Ask the team to reply"}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden="true"><path d="M5 12h13m-5-6 6 6-6 6"/></svg></button>}
    {error && <p role="alert" className="relative mt-2 leading-5 text-rose-200">Couldn’t confirm your request. Check the chat, then retry if needed.</p>}
  </div>;
}
