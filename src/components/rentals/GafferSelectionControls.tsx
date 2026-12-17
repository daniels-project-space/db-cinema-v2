"use client";
import { useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { ASSESSMENT_SECURITY_POLICY_VERSION, hasCashDepositPolicy, isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy, SECURITY_POLICY_VERSION } from "../../../shared/rentalSecurity";
import { gafferSelectionQuantityLimit } from "../../../shared/gafferSelectionQuantity";
import { withActionDeadline } from "@/lib/withActionDeadline";

function selectionError(error: unknown, fallback: string) {
  const code = (error as { data?: { code?: unknown } } | null)?.data?.code;
  switch (code) {
    case "KIT_CHANGED": return "Your kit changed. Check the current selection and try again.";
    case "KIT_DATES_REQUIRED": return "Ask Gaffer for this item with your rental dates and times first.";
    case "KIT_LISTING_LIMIT": return "Your kit can contain up to 12 different listings. Remove one before adding another.";
    case "KIT_EMAIL_REQUIRED": return "Add an email to your account before checking your kit.";
    case "KIT_CHECK_LIMIT": return "Too many kit checks. Please wait before trying again.";
    case "KIT_UNAVAILABLE": return "We couldn’t confirm availability for every selected item. Ask Gaffer to check again or suggest alternatives.";
    case "KIT_SUGGESTION_LIMIT": return "This suggestion doesn’t show enough stock for that quantity. Ask Gaffer to check again or suggest alternatives.";
    default: return fallback;
  }
}

export function GafferSelectionControls({ token, bookingId, messageId, item }: { token: string; bookingId?: string; messageId: string; item: any }) {
  return <SelectionControls key={JSON.stringify([token, bookingId ?? null, messageId, item.listingId])} token={token} bookingId={bookingId} messageId={messageId} item={item} />;
}

function SelectionControls({ token, bookingId, messageId, item }: { token: string; bookingId?: string; messageId: string; item: any }) {
  const scope = { token, ...(bookingId ? { bookingId: bookingId as any } : {}) };
  const selection = useQuery((api as any).gafferSelection.read, scope);
  const select = useMutation((api as any).gafferSelection.select);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const existing = selection?.lines.find((line: any) => String(line.listingId) === String(item.listingId));
  const differentSuggestion = !!existing && String(existing.messageId) !== messageId;
  const selected = differentSuggestion ? undefined : existing;
  const quantityLimit = gafferSelectionQuantityLimit(item);
  const cannotMoveSelection = differentSuggestion && existing.qty > quantityLimit;
  const quantity = selected?.qty ?? 0;
  const removeUnavailable = !selected || busy;
  const addUnavailable = !selection || busy || quantity >= quantityLimit;
  const update = async (qty: number, replaceDates = false) => {
    if (!selection || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const result = await withActionDeadline(select({ ...scope, messageId: messageId as any, listingId: item.listingId, qty, expectedRevision: selection.revision, ...(replaceDates ? { replaceDates: true } : {}) }), "Kit selection timed out");
      if (result?.revision !== selection.revision + 1) throw Error("Kit selection was not confirmed");
    }
    catch (failure) { setError(selectionError(failure, "We couldn’t update your kit. Check the selection and try again.")); }
    finally { inFlight.current = false; setBusy(false); }
  };
  if (quantityLimit === 0 && !selected) return null;
  return <div className="mt-3 grid gap-2 border-t border-white/10 pt-3">
    {!differentSuggestion && <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="whitespace-nowrap text-xs text-white/70">For your kit</span>
      <div role="group" aria-label={`Quantity of ${item.title} in your kit`} aria-busy={busy} className="flex items-center gap-2">
        <button type="button" aria-label={`Remove one ${item.title}`} aria-disabled={removeUnavailable} onClick={() => {
          if (!removeUnavailable) void update(quantity - 1);
        }} className="h-11 w-11 rounded-xl border border-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f] aria-disabled:opacity-40">−</button>
        <span aria-hidden="true" className="min-w-4 text-center text-sm">{quantity}</span>
        <span className="sr-only" role="status" aria-atomic="true">{quantity} selected</span>
        <button type="button" aria-label={`Add one ${item.title}`} aria-disabled={addUnavailable} onClick={() => {
          if (!addUnavailable) void update(quantity + 1);
        }} className="h-11 w-11 rounded-xl border border-[#e7bd85]/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f] aria-disabled:opacity-40">+</button>
      </div>
    </div>}
    {differentSuggestion && <button type="button" disabled={busy || cannotMoveSelection} onClick={() => update(existing.qty, true)} className="min-h-11 rounded-xl border border-[#e7bd85]/40 px-3 text-sm text-[#f6dfc1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f] disabled:opacity-40">Use these dates for {existing.qty} selected</button>}
    {cannotMoveSelection && <p className="text-xs text-white/65">These dates don’t have enough stock for your selected quantity.</p>}
    {error && <p role="alert" className="text-xs text-amber-100">{error}</p>}
  </div>;
}

export function GafferSelectionSummary({ token, bookingId }: { token: string; bookingId?: string }) {
  return <SelectionSummary key={JSON.stringify([token, bookingId ?? null])} token={token} bookingId={bookingId} />;
}

function SelectionSummary({ token, bookingId }: { token: string; bookingId?: string }) {
  const scope = { token, ...(bookingId ? { bookingId: bookingId as any } : {}) };
  const selection = useQuery((api as any).gafferSelection.read, scope);
  const quote = useAction((api as any).gafferSelection.quote);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<{ revision: number; message: string } | null>(null);
  const [estimate, setEstimate] = useState<{ total: number; security: number; securityPolicyVersion: string; holdAmount: number; savedCardLimit: number; cartPath: string; revision: number } | null>(null);
  if (!selection?.lines.length) return null;
  const count = selection.lines.reduce((sum: number, line: any) => sum + line.qty, 0);
  const current = estimate && estimate.revision === selection.revision ? estimate : null;
  const check = async () => {
    if (inFlight.current) return;
    const revision = selection.revision;
    inFlight.current = true; setBusy(true); setError(null); setEstimate(null);
    try {
      const result = await withActionDeadline(quote({ ...scope, expectedRevision: revision }), "Kit quote timed out");
      if (!result || typeof result.cartPath !== "string" || !/^\/cart\/quote\/[A-Za-z0-9_-]{43}$/.test(result.cartPath)
        || ![result.total, result.security, result.holdAmount, result.savedCardLimit].every(amount => Number.isFinite(amount) && amount >= 0)
        || typeof result.securityPolicyVersion !== "string" || !result.securityPolicyVersion.trim()) {
        throw Error("Kit quote was not confirmed");
      }
      setEstimate({ ...result, revision });
    } catch (failure) {
      setError({ revision, message: selectionError(failure, "We couldn’t confirm this kit. Please try again or ask the team.") });
    }
    finally { inFlight.current = false; setBusy(false); }
  };
  return <section data-testid="gaffer-selection-summary" aria-label="Selected kit" className="my-4 grid shrink-0 gap-4 overflow-hidden rounded-[24px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(186,133,76,.2),transparent_52%),linear-gradient(145deg,rgba(52,53,56,.96),rgba(21,22,25,.98)_60%)] p-4 text-white shadow-[inset_0_1px_rgba(255,255,255,.12),0_18px_40px_rgba(0,0,0,.3)] backdrop-blur-xl sm:p-5">
    <div className="flex items-center gap-3"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#e6bd85]/30 bg-[#e6bd85]/10 text-[#f5cf93]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-5 w-5"><path d="m3 8 9-5 9 5-9 5-9-5Zm0 0v8l9 5 9-5V8M12 13v8"/></svg></span><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.15em] text-[#e6bd85]">New booking</p><strong className="mt-1 block text-base">Your selected kit</strong><p className="mt-1 text-xs text-white/65">{count} item{count === 1 ? "" : "s"} · {selection.lines.length} listing{selection.lines.length === 1 ? "" : "s"}</p></div></div>
    <button type="button" aria-disabled={busy} onClick={check} className="min-h-11 rounded-xl bg-gradient-to-r from-[#f8d69d] to-[#c99760] px-4 text-sm font-semibold text-[#21170e] shadow-[inset_0_1px_rgba(255,255,255,.45)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:opacity-50">{busy ? "Checking your kit…" : "Check selected kit"}</button>
    {current && <div role="status" className="grid gap-2 text-xs leading-relaxed text-emerald-100"><p>New booking · collection estimate: £{current.total.toFixed(2)}{current.security > 0 ? ` including a £${current.security.toFixed(2)} ${hasCashDepositPolicy(current.securityPolicyVersion) ? "refundable deposit" : "security payment"}` : ""}. This does not change an existing rental. Not reserved; checkout rechecks availability.</p>{(isSetupIntentSecurityPolicy(current.securityPolicyVersion) || current.securityPolicyVersion === SECURITY_POLICY_VERSION || hasCashDepositPolicy(current.securityPolicyVersion) && current.securityPolicyVersion !== ASSESSMENT_SECURITY_POLICY_VERSION) && <p>Saved-card claim limit: £{current.savedCardLimit.toFixed(2)}. This amount is not charged or held; claims follow your rental terms.</p>}{isCardHoldSecurityPolicy(current.securityPolicyVersion) && current.holdAmount > 0 && <p>A separate £{current.holdAmount.toFixed(2)} card hold temporarily reserves funds; it is not included in the estimate.</p>}<a href={current.cartPath} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-200/30 px-3 font-semibold text-emerald-100">Review kit and checkout</a></div>}
    {error && error.revision === selection.revision && <p role="alert" className="text-xs text-amber-100">{error.message}</p>}
  </section>;
}
