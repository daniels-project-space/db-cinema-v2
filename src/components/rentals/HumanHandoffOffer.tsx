"use client";

import { useRef, useState } from "react";
import { withActionDeadline } from "@/lib/withActionDeadline";

export function WidgetTeamSupport({ onResume }: { onResume: () => Promise<{ ok?: boolean }> }) {
  const pending = useRef(false);
  const [state, setState] = useState<"ready" | "pending" | "error">("ready");
  async function resume() {
    if (pending.current) return;
    pending.current = true;
    setState("pending");
    try {
      const receipt = await withActionDeadline(onResume(), "Gaffer return timed out");
      if (receipt?.ok !== true) throw Error("No confirmation received");
      setState("ready");
    } catch {
      setState("error");
    } finally {
      pending.current = false;
    }
  }
  return <section aria-label="Team support status" className="relative z-10 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-amber-100/15 bg-amber-100/[.055] px-3 py-2">
    <p className="text-[11px] leading-relaxed text-amber-50/80">The team has your chat. Their reply will appear here.</p>
    <button type="button" data-testid="widget-resume-gaffer" aria-disabled={state === "pending"} onClick={() => void resume()} className="inline-flex min-h-11 items-center rounded-xl border border-amber-100/25 px-3 text-left text-xs font-semibold text-amber-100 hover:bg-amber-100/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-55">{state === "error" ? "Retry return to Gaffer" : state === "pending" ? "Returning to Gaffer…" : "Return to Gaffer"}</button>
    {state === "error" && <p role="alert" className="basis-full text-xs text-rose-200">Couldn’t confirm the switch. Try again.</p>}
  </section>;
}

export function HumanHandoffOffer({ onRequest }: { onRequest: () => Promise<{ ok?: boolean }> }) {
  const pending = useRef(false);
  const requestButton = useRef<HTMLButtonElement>(null);
  const moveFocusToReceipt = useRef(false);
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(false), [error, setError] = useState(false);
  async function request() {
    if (pending.current || sent) return;
    pending.current = true; setBusy(true); setError(false);
    try {
      const receipt = await withActionDeadline(onRequest(), "Team request timed out");
      if (receipt?.ok !== true) throw Error("The team request could not be confirmed.");
      moveFocusToReceipt.current = document.activeElement === requestButton.current;
      setSent(true);
    }
    catch { setError(true); }
    finally { pending.current = false; setBusy(false); }
  }
  return <div data-testid="human-handoff-offer" aria-busy={busy} className="relative mt-3 min-w-0 overflow-hidden rounded-[20px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.16),transparent_52%),linear-gradient(145deg,rgba(43,44,48,.96),rgba(23,24,27,.97))] p-4 text-xs shadow-[0_16px_36px_rgba(0,0,0,.25),inset_0_1px_rgba(255,255,255,.1)] backdrop-blur-2xl">
    <span aria-hidden="true" className="pointer-events-none absolute -right-5 -top-8 h-20 w-20 rounded-full bg-amber-100/[0.08] blur-2xl" />
    <div className="relative flex items-start gap-3">
      <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-amber-100/25 bg-amber-100/[0.08] text-amber-100 shadow-[0_0_22px_#e6c99520]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h8A2.5 2.5 0 0 1 17 6.5v4a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 2v-2.3A2.5 2.5 0 0 1 4 10.5z"/><path d="M9 16.5A2.5 2.5 0 0 0 11.5 19h4l3 1.5v-2.2a2.5 2.5 0 0 0 1.5-2.3v-2.5"/><path d="M7.5 8h5.5M7.5 10.5h3.5"/></svg></span>
      <div className="min-w-0"><p className="text-base font-semibold leading-snug tracking-tight text-white">Team support</p><p className="mt-1 text-xs leading-relaxed text-white/65">Gaffer pauses when you ask the team, and may return after four hours without a team reply.</p></div>
    </div>
    {sent ? <p role="status" tabIndex={-1} ref={receipt => {
      if (!receipt || !moveFocusToReceipt.current) return;
      moveFocusToReceipt.current = false;
      receipt.focus({ preventScroll: true });
    }} className="relative mt-3 rounded-xl border border-emerald-200/15 bg-emerald-200/[0.06] px-3 py-2 text-emerald-100/85">Request sent. The team can reply here.</p> : <button type="button" ref={requestButton} onClick={() => void request()} aria-disabled={busy} className="relative mt-4 inline-flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-[#f1d0a5]/25 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 font-semibold text-[#21170e] shadow-[inset_0_1px_rgba(255,255,255,.35)] transition-[filter] hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 motion-reduce:transition-none aria-disabled:opacity-50"><span>{busy ? "Sending request…" : error ? "Retry team request" : "Ask the team to reply"}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden="true"><path d="M5 12h13m-5-6 6 6-6 6"/></svg></button>}
    {error && <p role="alert" className="relative mt-2 leading-5 text-rose-200">Couldn’t confirm your request. Check the chat, then retry if needed.</p>}
  </div>;
}
