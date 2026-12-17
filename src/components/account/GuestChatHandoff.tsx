"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { withActionDeadline } from "@/lib/withActionDeadline";

export const GUEST_CHAT_HANDOFF_KEY = "dbc_guest_chat_handoff_v1";
type Handoff = { requestId: string; transcript: string };

function readGuestHandoff(): Handoff | null {
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_CHAT_HANDOFF_KEY) || "null");
    if (typeof saved?.requestId === "string" && /^guest_[a-zA-Z0-9_-]{16,80}$/.test(saved.requestId) &&
      typeof saved.transcript === "string" && saved.transcript.trim() && saved.transcript.length <= 8000) {
      return { requestId: saved.requestId, transcript: saved.transcript };
    }
  } catch {}
  return null;
}

function sameGuestHandoff(first: Handoff | null, second: Handoff) {
  return first?.requestId === second.requestId && first.transcript === second.transcript;
}

export function GuestChatHandoff({ token, email }: { token: string; email: string }) {
  return <GuestChatHandoffForAccount key={token} token={token} email={email} />;
}

function GuestChatHandoffForAccount({ token, email }: { token: string; email: string }) {
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const mounted = useRef(false);
  const transfer = useMutation(api.chat.importGuestHistory);
  useEffect(() => {
    mounted.current = true;
    setHandoff(readGuestHandoff());
    function syncHandoff(event: StorageEvent) {
      if (event.storageArea !== localStorage || (event.key !== GUEST_CHAT_HANDOFF_KEY && event.key !== null)) return;
      setHandoff(readGuestHandoff());
      setError("");
    }
    window.addEventListener("storage", syncHandoff);
    return () => {
      mounted.current = false;
      window.removeEventListener("storage", syncHandoff);
    };
  }, [token]);
  if (!handoff) return null;
  async function save() {
    if (!handoff || saving.current) return;
    saving.current = true;
    setBusy(true); setError("");
    try {
      await withActionDeadline(transfer({ token, ...handoff }), "Guest conversation save timed out");
      if (!mounted.current) return;
      const current = readGuestHandoff();
      if (current && !sameGuestHandoff(current, handoff)) {
        setHandoff(current);
        return;
      }
      if (current) localStorage.removeItem(GUEST_CHAT_HANDOFF_KEY);
      setHandoff(null);
      window.dispatchEvent(new Event("dbc:open-renter-notifications"));
    } catch {
      if (mounted.current && sameGuestHandoff(readGuestHandoff(), handoff)) {
        setError("We couldn’t confirm whether the conversation was saved. You can try again safely.");
      }
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return <section aria-label="Save guest conversation" className="fixed bottom-4 right-4 z-[100] max-h-[calc(100dvh-2rem)] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-[24px] border border-amber-100/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.18),transparent_50%),linear-gradient(145deg,rgba(43,43,46,.98),rgba(20,21,24,.99))] p-4 text-sm text-white/80 shadow-[inset_0_1px_rgba(255,255,255,.1),0_18px_48px_rgba(0,0,0,.4)] backdrop-blur-xl sm:p-5">
    <div className="flex items-start gap-3"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-100/20 bg-amber-100/[.07] text-amber-100"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4 3v-3.3A2.5 2.5 0 0 1 4 13.5z"/><path d="M8 8h8M8 11h5"/></svg></span><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/55">Your conversation</p><strong className="mt-1 block text-base text-white">Save your guest chat?</strong></div></div>
    <p className="mt-3 leading-relaxed [overflow-wrap:anywhere]">Add a copy to {email}. It will be marked as unverified guest history. You can then enable alerts.</p>
    <details className="mt-3 rounded-xl border border-white/10 bg-white/[.035] px-3"><summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold text-amber-100/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Preview conversation</summary><div role="region" aria-label="Guest conversation preview" tabIndex={0} className="mb-3 max-h-36 overflow-auto whitespace-pre-wrap rounded-lg border-t border-white/10 pt-3 text-xs leading-relaxed text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 [overflow-wrap:anywhere]">{handoff.transcript}</div></details>
    <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className="min-h-11 flex-1 rounded-xl border border-amber-100/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#21170e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">{busy ? "Saving…" : "Save and set up alerts"}</button><button type="button" disabled={busy} onClick={() => setHandoff(null)} className="min-h-11 rounded-xl border border-white/10 px-4 py-2 text-xs text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">Not now</button></div>
    {error && <p role="alert" className="mt-2 text-amber-100">{error}</p>}
  </section>;
}
