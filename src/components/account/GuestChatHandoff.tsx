"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { usePathname } from "next/navigation";
import { useAccount } from "@/components/account/AccountProvider";
import { createClientRequestId } from "@/lib/clientRequestId";
import { buildGuestTranscript, type GuestMessage } from "../../../shared/unifiedConversation";

export const GUEST_CHAT_HANDOFF_KEY = "dbc_guest_chat_handoff_v1";
/** A saved guest chat is only carried into an account signed in on this browser within a day. */
const GUEST_HANDOFF_TTL_MS = 24 * 60 * 60 * 1000;
type Handoff = { requestId: string; transcript: string; savedAt?: number };
const inFlight = new Set<string>();

function readGuestHandoff(): Handoff | null {
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_CHAT_HANDOFF_KEY) || "null");
    if (typeof saved?.requestId === "string" && /^guest_[a-zA-Z0-9_-]{16,80}$/.test(saved.requestId) &&
      typeof saved.transcript === "string" && saved.transcript.trim() && saved.transcript.length <= 8000) {
      if (typeof saved.savedAt === "number" && Date.now() - saved.savedAt > GUEST_HANDOFF_TTL_MS) {
        localStorage.removeItem(GUEST_CHAT_HANDOFF_KEY);
        return null;
      }
      return { requestId: saved.requestId, transcript: saved.transcript, savedAt: saved.savedAt };
    }
  } catch {}
  return null;
}

/** Keep the latest guest chat ready to move into the renter's account the moment they sign in. */
export function persistGuestHandoff(messages: GuestMessage[]) {
  try {
    if (!messages.some(message => message.role === "user" && message.content?.trim())) return false;
    const transcript = buildGuestTranscript(messages);
    const current = readGuestHandoff();
    if (current?.transcript === transcript) return true;
    localStorage.setItem(GUEST_CHAT_HANDOFF_KEY, JSON.stringify({ requestId: `guest_${createClientRequestId()}`, transcript, savedAt: Date.now() }));
    return true;
  } catch { return false; }
}

function sameGuestHandoff(first: Handoff | null, second: Handoff) {
  return first?.requestId === second.requestId && first.transcript === second.transcript;
}

/** Site-wide: converts a saved guest chat as soon as the visitor is signed in (the account page mounts its own). */
export function GuestChatAutoConvert() {
  const pathname = usePathname();
  const account = useAccount();
  if (pathname === "/account" || !account.token || !account.me?.email) return null;
  return <GuestChatHandoff token={account.token} email={account.me.email} />;
}

export function GuestChatHandoff({ token, email }: { token: string; email: string }) {
  return <GuestChatHandoffForAccount key={token} token={token} email={email} />;
}

/** Signing up or in converts the guest chat into the member's general conversation automatically. */
function GuestChatHandoffForAccount({ token, email }: { token: string; email: string }) {
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [moved, setMoved] = useState(false);
  const saving = useRef(false);
  const mounted = useRef(false);
  const autoTried = useRef<string | null>(null);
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
  useEffect(() => {
    if (!handoff || autoTried.current === handoff.requestId) return;
    autoTried.current = handoff.requestId;
    void save(handoff);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff]);
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(false), 7000);
    return () => clearTimeout(timer);
  }, [moved]);
  async function save(target = handoff) {
    if (!target || saving.current || inFlight.has(target.requestId)) return;
    saving.current = true;
    inFlight.add(target.requestId);
    setBusy(true); setError("");
    try {
      await withActionDeadline(transfer({ token, requestId: target.requestId, transcript: target.transcript }), "Guest conversation save timed out");
      if (!mounted.current) return;
      const current = readGuestHandoff();
      if (current && !sameGuestHandoff(current, target)) {
        setHandoff(current);
        return;
      }
      if (current) localStorage.removeItem(GUEST_CHAT_HANDOFF_KEY);
      setHandoff(null);
      setMoved(true);
    } catch {
      if (mounted.current && sameGuestHandoff(readGuestHandoff(), target)) {
        setError("We couldn’t confirm your guest chat moved across. You can try again safely.");
      }
    } finally {
      inFlight.delete(target.requestId);
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  if (!handoff) return moved ? <p role="status" data-testid="guest-chat-moved" className="fixed bottom-4 left-1/2 z-[100] w-[min(22rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-amber-100/25 bg-[linear-gradient(145deg,rgba(43,43,46,.98),rgba(20,21,24,.99))] px-4 py-3 text-sm text-white/85 shadow-[0_18px_48px_rgba(0,0,0,.4)] backdrop-blur-xl">
    <strong className="block text-amber-100">Your guest chat is saved</strong>
    It’s now in your conversation with us, so you can pick up right where you left off.
  </p> : null;
  if (!error) return null;
  return <section aria-label="Move guest conversation" className="fixed bottom-4 right-4 z-[100] max-h-[calc(100dvh-2rem)] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-[24px] border border-amber-100/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.18),transparent_50%),linear-gradient(145deg,rgba(43,43,46,.98),rgba(20,21,24,.99))] p-4 text-sm text-white/80 shadow-[inset_0_1px_rgba(255,255,255,.1),0_18px_48px_rgba(0,0,0,.4)] backdrop-blur-xl sm:p-5">
    <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-amber-100/55">Your conversation</p>
    <strong className="mt-1 block text-base text-white">Finish moving your guest chat</strong>
    <p className="mt-3 leading-relaxed [overflow-wrap:anywhere]">We’ll add it to {email}’s conversation, marked as guest history.</p>
    <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className="min-h-11 flex-1 rounded-xl border border-amber-100/20 bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#21170e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">{busy ? "Saving…" : "Try again"}</button><button type="button" disabled={busy} onClick={() => { setHandoff(null); setError(""); }} className="min-h-11 rounded-xl border border-white/10 px-4 py-2 text-xs text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">Not now</button></div>
    <p role="alert" className="mt-2 text-amber-100">{error}</p>
  </section>;
}
