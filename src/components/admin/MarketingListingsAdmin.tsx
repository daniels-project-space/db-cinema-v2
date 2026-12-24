"use client";
import { useEffect, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { SmartImage } from "@/components/SmartImage";

type Draft = { marketingOnly: boolean | null; expectedUpdatedAt?: number };
type Pending = { requestId: string; changes: Array<Draft & { listingId: Id<"listings"> }> };
type SaveConflict = { listingId: Id<"listings">; reason: "changed" | "removed"; latestUpdatedAt: number | null; marketingOnly: boolean | null };
type ReviewDraft = { kind: "review"; sourceRequestId: string; changes: Pending["changes"]; conflicts: SaveConflict[] };
// Old tabs use v1 and do not participate in Web Locks. Never overwrite their key.
const LEGACY_KEY = "dbc_marketing_save_pending_v1";
const PENDING_KEY = "dbc_marketing_save_pending_v2";
const RECOVERY_PREFIX = "dbc_marketing_save_recovery_v2:";
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validChanges(value: unknown): value is Pending["changes"] {
  if (!Array.isArray(value) || !value.length || value.length > 500) return false;
  const ids = new Set<string>();
  return value.every(change => {
    if (!change || typeof change !== "object" || typeof change.listingId !== "string" || !change.listingId || ids.has(change.listingId) ||
      !(change.marketingOnly === null || typeof change.marketingOnly === "boolean") ||
      !(change.expectedUpdatedAt === undefined || Number.isSafeInteger(change.expectedUpdatedAt) && change.expectedUpdatedAt >= 0)) return false;
    ids.add(change.listingId); return true;
  });
}
function validConflicts(value: unknown, changes: Pending["changes"]): value is SaveConflict[] {
  if (!Array.isArray(value) || value.length > changes.length) return false;
  const ids = new Set<string>(), changed = new Set(changes.map(change => change.listingId));
  return value.every(conflict => {
    if (!conflict || typeof conflict !== "object" || typeof conflict.listingId !== "string" || !changed.has(conflict.listingId) || ids.has(conflict.listingId)) return false;
    const valid = conflict.reason === "removed" ? conflict.latestUpdatedAt === null && conflict.marketingOnly === null
      : conflict.reason === "changed" && Number.isSafeInteger(conflict.latestUpdatedAt) && conflict.latestUpdatedAt >= 0 && typeof conflict.marketingOnly === "boolean";
    ids.add(conflict.listingId); return valid;
  });
}
function validPending(value: unknown): value is Pending {
  if (!value || typeof value !== "object" || !("requestId" in value) || !("changes" in value)) return false;
  return typeof value.requestId === "string" && requestIdPattern.test(value.requestId) && validChanges(value.changes);
}
function validReview(value: unknown): value is ReviewDraft {
  if (!value || typeof value !== "object" || !("kind" in value) || value.kind !== "review" || !("sourceRequestId" in value) || !("changes" in value) || !("conflicts" in value)) return false;
  return typeof value.sourceRequestId === "string" && requestIdPattern.test(value.sourceRequestId) && validChanges(value.changes) && validConflicts(value.conflicts, value.changes);
}
export function MarketingListingsAdmin({ token }: { token: string }) {
  const result = useQuery(api.marketingAdmin.list, { token });
  const savedDrafts = useQuery(api.marketingAdmin.savedDrafts, { token });
  const saveTags = useAction(api.marketingAdmin.saveThroughManager);
  const removeSavedDraft = useMutation(api.marketingAdmin.removeSavedDraft);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [legacyPending, setLegacyPending] = useState<Pending | null>(null);
  const [conflicts, setConflicts] = useState<SaveConflict[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [reviewSource, setReviewSource] = useState<string | null>(null);
  const [restoredId, setRestoredId] = useState<Id<"marketing_saved_drafts"> | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [storageReady, setStorageReady] = useState(false);
  const [storageBlocked, setStorageBlocked] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      const legacyRaw = localStorage.getItem(LEGACY_KEY);
      let value = localStorage.getItem(PENDING_KEY);
      const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key): key is string => !!key && key.startsWith(RECOVERY_PREFIX));
      if (keys.length > 1) throw Error("Multiple pending saves need review");
      if (legacyRaw) {
        const legacy: unknown = JSON.parse(legacyRaw);
        if (!validPending(legacy)) throw Error("Invalid older pending save");
        if (value && value !== JSON.stringify(legacy)) throw Error("Multiple pending saves need review");
        if (keys.length && (keys[0] !== RECOVERY_PREFIX + legacy.requestId || localStorage.getItem(keys[0]) !== JSON.stringify(legacy))) throw Error("Multiple pending saves need review");
        setLegacyPending(legacy); return;
      }
      if (keys.length === 1) {
        const recoveryRaw = localStorage.getItem(keys[0]);
        const recovery: unknown = recoveryRaw && JSON.parse(recoveryRaw);
        if (!validPending(recovery) || keys[0] !== RECOVERY_PREFIX + recovery.requestId) throw Error("Invalid recovery copy");
        if (!value) { localStorage.setItem(PENDING_KEY, JSON.stringify(recovery)); value = JSON.stringify(recovery); }
        else {
          const current: unknown = JSON.parse(value);
          if (validPending(current) && JSON.stringify(current) === JSON.stringify(recovery)) { /* pending request remains recoverable */ }
          else if (validReview(current) && current.sourceRequestId === recovery.requestId) localStorage.removeItem(keys[0]);
          else throw Error("Conflicting pending saves need review");
        }
      }
      if (!value) return;
      const saved = JSON.parse(value) as Pending | ReviewDraft;
      if (!saved || typeof saved !== "object") throw Error("Invalid saved state");
      if ("kind" in saved && saved.kind === "review") {
        if (!validReview(saved)) throw Error("Invalid review draft");
        setDrafts(Object.fromEntries(saved.changes.map(({ listingId, ...draft }) => [listingId, draft])));
        setConflicts(saved.conflicts); setReviewing(true); setReviewSource(saved.sourceRequestId);
        return;
      }
      if (!validPending(saved)) throw Error("Invalid pending save");
      setPending(saved);
      setDrafts(Object.fromEntries(saved.changes.map(({ listingId, ...draft }) => [listingId, draft])));
    } catch { setStorageBlocked(true); setError("A pending save could not be restored. Contact the team before making another change."); }
    finally { setStorageReady(true); }
  }, []);
  const items = result?.items ?? [];
  const visible = items.filter(l => l.title.toLowerCase().includes(search.toLowerCase()) &&
    (filter === "all" || (filter === "marketing" ? l.marketingOnly : !l.marketingOnly)));
  const dirty = Object.keys(drafts).length;
  const storageLocked = !storageReady || storageBlocked || !!legacyPending;
  const conflictedIds = new Set(conflicts.map(conflict => conflict.listingId));
  function reviewState(next: Record<string, Draft>, nextConflicts: SaveConflict[]): ReviewDraft {
    if (!reviewSource) throw Error("The preserved draft needs review before continuing.");
    return { kind: "review", sourceRequestId: reviewSource, changes: Object.entries(next).map(([id, draft]) => ({ listingId: id as Id<"listings">, ...draft })), conflicts: nextConflicts };
  }
  function assertStoredState() {
    if (localStorage.getItem(LEGACY_KEY) !== null) throw Error("An older admin tab has a pending save. Close other admin tabs and reload before continuing.");
    const expected = pending ? JSON.stringify(pending) : reviewing ? JSON.stringify(reviewState(drafts, conflicts)) : null;
    if (localStorage.getItem(PENDING_KEY) !== expected) throw Error("A save or preserved draft changed in another tab. Reload this page before continuing.");
  }
  async function withSaveLock<T>(work: () => Promise<T> | T): Promise<T> {
    if (!navigator.locks) throw Error("This browser cannot safely coordinate saves between tabs. Use a supported browser.");
    return navigator.locks.request("dbc-marketing-save", { ifAvailable: true }, lock => {
      if (!lock) throw Error("Another tab is saving these listings. Wait and reload this page.");
      assertStoredState();
      return work();
    });
  }
  async function recoverLegacy() {
    if (!legacyPending || saving.current) return;
    saving.current = true; setBusy(true); setError("");
    try {
      if (!navigator.locks) throw Error("This browser cannot safely coordinate saves between tabs. Use a supported browser.");
      await navigator.locks.request("dbc-marketing-save", { ifAvailable: true }, lock => {
        if (!lock) throw Error("Another tab is saving these listings. Wait and reload this page.");
        const encoded = JSON.stringify(legacyPending), current = localStorage.getItem(PENDING_KEY);
        if (localStorage.getItem(LEGACY_KEY) !== encoded || current !== null && current !== encoded) throw Error("A pending save changed. Reload and review it before continuing.");
        const recovery = localStorage.getItem(RECOVERY_PREFIX + legacyPending.requestId);
        if (recovery !== null && recovery !== encoded) throw Error("A recovery copy differs. Contact the team before continuing.");
        localStorage.setItem(RECOVERY_PREFIX + legacyPending.requestId, encoded);
        localStorage.setItem(PENDING_KEY, encoded);
        localStorage.removeItem(LEGACY_KEY);
      });
      setPending(legacyPending); setDrafts(Object.fromEntries(legacyPending.changes.map(({ listingId, ...draft }) => [listingId, draft])));
      setLegacyPending(null); setMessage("The older save is preserved. Retry it to check its outcome.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not recover the older save."); }
    finally { saving.current = false; setBusy(false); }
  }
  async function save() {
    if (storageLocked || saving.current || conflicts.length || !dirty) return;
    saving.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      await withSaveLock(async () => {
        const operation = pending ?? { requestId: crypto.randomUUID(), changes: Object.entries(drafts).map(([id, d]) => ({ listingId: id as Id<"listings">, ...d })) };
        const recoveryKey = RECOVERY_PREFIX + operation.requestId;
        try { localStorage.setItem(recoveryKey, JSON.stringify(operation)); localStorage.setItem(PENDING_KEY, JSON.stringify(operation)); }
        catch { setStorageBlocked(true); throw Error("Could not preserve the pending save on this device. Reload before continuing."); }
        setPending(operation);
        const saved = await saveTags({ token, ...operation, conflictRecovery: true });
        if (localStorage.getItem(PENDING_KEY) !== JSON.stringify(operation)) {
          setStorageBlocked(true);
          throw Error("The pending save changed in another tab. Reload and contact the team to reconcile it.");
        }
        if ("status" in saved) {
          if (saved.status !== "conflict" && saved.status !== "rejected") throw Error("The save result could not be verified. Retry the pending save.");
          const nextConflicts = saved.status === "conflict" ? saved.conflicts : [];
          if (saved.status === "conflict" && (!nextConflicts.length || !validConflicts(nextConflicts, operation.changes))) throw Error("The save result could not be verified. Retry the pending save.");
          localStorage.setItem(PENDING_KEY, JSON.stringify({ kind: "review", sourceRequestId: operation.requestId, changes: operation.changes, conflicts: nextConflicts } satisfies ReviewDraft));
          try { localStorage.removeItem(recoveryKey); } catch { setStorageBlocked(true); throw Error("Reload to recover the preserved review."); }
          setPending(null); setConflicts(nextConflicts); setReviewing(true); setReviewSource(operation.requestId);
          setError(saved.status === "conflict" ? "Nothing was saved. Review the changed listings before saving again." : `Nothing was saved. ${saved.message}`);
          return;
        }
        if (!Number.isSafeInteger(saved.saved) || saved.saved !== operation.changes.length) throw Error("The save result could not be verified. Retry the pending save.");
        localStorage.removeItem(PENDING_KEY);
        try { localStorage.removeItem(recoveryKey); } catch { setStorageBlocked(true); throw Error("Reload to confirm the saved request."); }
        setPending(null); setDrafts({});
        setConflicts([]); setReviewing(false); setReviewSource(null);
        let draftNotice = "";
        if (restoredId) {
          try { await removeSavedDraft({ token, draftId: restoredId }); setRestoredId(null); }
          catch { draftNotice = " The old preserved draft could not be removed; you can delete it below."; }
        }
        setMessage(`Saved ${saved.saved} ${saved.saved === 1 ? "listing" : "listings"}. Baskets update immediately.${draftNotice}`);
      });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save tags."); }
    finally { saving.current = false; setBusy(false); }
  }
  function persistReview(next: Record<string, Draft>, nextConflicts: SaveConflict[]) {
    const review = reviewState(next, nextConflicts);
    if (review.changes.length) localStorage.setItem(PENDING_KEY, JSON.stringify(review));
    else localStorage.removeItem(PENDING_KEY);
  }
  async function resolveConflict(conflict: SaveConflict, keepMyChange: boolean) {
    if (saving.current) return;
    saving.current = true; setBusy(true);
    const next = { ...drafts };
    if (keepMyChange && conflict.latestUpdatedAt !== null && next[conflict.listingId])
      next[conflict.listingId] = { ...next[conflict.listingId], expectedUpdatedAt: conflict.latestUpdatedAt };
    else delete next[conflict.listingId];
    const nextConflicts = conflicts.filter(item => item.listingId !== conflict.listingId);
    try {
      await withSaveLock(() => persistReview(next, nextConflicts));
    setDrafts(next); setConflicts(nextConflicts); setReviewing(Object.keys(next).length > 0); if (!Object.keys(next).length) setReviewSource(null);
      setError(""); setMessage(keepMyChange ? "Kept your choice for the next save." : "Used the latest saved choice; your other edits are preserved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not preserve your choices. Try again before leaving this page."); }
    finally { saving.current = false; setBusy(false); }
  }
  async function changeDraft(id: string, value: Draft) {
    if (saving.current) return;
    const next = { ...drafts, [id]: value };
    if (!reviewing) { setMessage(""); setDrafts(next); return; }
    saving.current = true; setBusy(true);
    try { await withSaveLock(() => persistReview(next, conflicts)); setMessage(""); setDrafts(next); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not preserve your choices. Try again before leaving this page."); }
    finally { saving.current = false; setBusy(false); }
  }
  async function discardDrafts() {
    if (saving.current) return;
    saving.current = true; setBusy(true);
    try {
      if (reviewing) await withSaveLock(() => localStorage.removeItem(PENDING_KEY));
      setDrafts({}); setConflicts([]); setReviewing(false); setReviewSource(null); setRestoredId(null); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not remove the preserved draft. Try again."); }
    finally { saving.current = false; setBusy(false); }
  }
  if (!result) return <p className="mt-6 text-sm text-white/50">Loading listings…</p>;
  if (!result.authorized) return <p className="mt-6 text-sm text-rose-300">Unlock the admin panel to manage listings.</p>;
  return <section data-testid="marketing-admin" className="mt-6 space-y-4">
    <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 sm:p-5">
      <h2 className="text-xl font-semibold text-white">Marketing-only listings</h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-white/55">Keep these listings visible for browsing, then show them as unavailable in the basket with available alternatives. Saved changes update open baskets immediately.</p>
      <p className="mt-2 text-xs leading-5 text-white/45">New listings appear here automatically. Known marketing models are tagged automatically; your manual choices survive imports. Untagging still checks actual stock and rental dates.</p>
      <p data-testid="marketing-count" className="mt-3 text-xs text-accent-300">{items.filter(l => l.marketingOnly).length} tagged · {items.length} listings</p>
    </div>
    <div className="sticky top-20 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-[#141414] p-3">
      <input aria-label="Search listings" placeholder="Search any listing…" value={search} onChange={e => setSearch(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none" />
      <div role="group" aria-label="Filter listings" className="flex w-full flex-wrap gap-2 sm:w-auto">
        {[["all", "All listings"], ["marketing", "Marketing only"], ["other", "Not marketing only"]].map(([value,label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={`rounded-lg px-3 py-2 text-xs ${filter === value ? "bg-white text-black" : "bg-white/5 text-white/60"}`}>{label}</button>)}
      </div>
      <button data-testid="save-marketing-tags" disabled={storageLocked || !dirty || busy || conflicts.length > 0} onClick={save} className="btn-primary px-4 py-2 text-sm disabled:opacity-40">{busy ? "Saving…" : pending ? "Retry pending save" : `Save${dirty ? ` ${dirty} ${dirty === 1 ? "change" : "changes"}` : " changes"}`}</button>
      {dirty > 0 && !pending && <button disabled={storageLocked || busy} onClick={discardDrafts} className="text-xs text-white/60 underline">Discard changes</button>}
    </div>
    {message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {legacyPending && <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/[.06] p-4 text-sm text-amber-100">
      <p>An older pending save needs to be checked. Close all other admin tabs before recovering it.</p>
      <button type="button" disabled={busy || storageBlocked} onClick={() => void recoverLegacy()} className="mt-2 underline disabled:opacity-40">I closed the other tabs — recover the save</button>
    </div>}
    {pending && <p role="status" className="text-sm text-amber-200">This save has not been confirmed. Retry it before editing; your choices remain on this device.</p>}
    {reviewing && !conflicts.length && <p role="status" className="text-sm text-amber-200">These preserved choices are not live until saved.</p>}
    {conflicts.length > 0 && <div data-testid="marketing-save-conflicts" className="rounded-xl border border-amber-400/30 bg-amber-400/[.06] p-4 text-sm text-white/75">
      <p className="font-medium text-amber-200">Your {dirty} unsaved choices are preserved.</p>
      <p className="mt-1 text-xs text-white/55">Review each changed listing. Keeping your choice applies it over the latest saved value on the next save.</p>
      <ul className="mt-3 space-y-3">{conflicts.map(conflict => {
        const listing = items.find(item => item._id === conflict.listingId);
        const draft = drafts[conflict.listingId];
        const latest = conflict.reason === "removed" ? "Listing removed" : conflict.marketingOnly ? "Marketing only" : "Not marketing only";
        const desired = draft?.marketingOnly === null ? "Automatic tagging" : draft?.marketingOnly ? "Marketing only" : "Not marketing only";
        return <li key={conflict.listingId} className="rounded-lg border border-white/10 bg-black/20 p-3">
          <p className="font-medium text-white">{listing?.title ?? "Removed listing"}</p>
          <p className="mt-1 text-xs text-white/55">Latest saved value: {latest}. Your unsaved choice: {desired}.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" disabled={busy || storageLocked} onClick={() => void resolveConflict(conflict, false)} className="text-xs text-white/70 underline disabled:opacity-40">{conflict.reason === "removed" ? "Discard removed edit" : "Use latest saved value"}</button>
            {conflict.reason === "changed" && <button type="button" disabled={busy || storageLocked} onClick={() => void resolveConflict(conflict, true)} className="text-xs text-amber-200 underline disabled:opacity-40">Keep my choice</button>}
          </div>
        </li>;
      })}</ul>
    </div>}
    {!!savedDrafts?.drafts.length && <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-400/5 p-4 text-sm text-amber-100">
      <p>Preserved drafts are not live. Restore one to review its choices.</p>
      {savedDrafts.drafts.map(draft => <div key={draft._id} className="flex flex-wrap items-center gap-3">
        <span>{draft.changes.length} changes · {new Date(draft.createdAt).toLocaleString("en-GB")}</span>
        <button type="button" disabled={storageLocked || busy || dirty > 0} onClick={() => {
          setDrafts(Object.fromEntries(draft.changes.map(({ listingId, ...value }) => [listingId, value])));
          setRestoredId(draft._id);
          setMessage("Draft restored. Its choices are not live until saved."); setError("");
        }} className="underline disabled:opacity-40">Restore draft</button>
        <button type="button" disabled={storageLocked || busy} onClick={() => void removeSavedDraft({ token, draftId: draft._id }).catch(e => setError(e instanceof Error ? e.message : "Could not remove draft."))} className="underline disabled:opacity-40">Delete draft</button>
      </div>)}
    </div>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {visible.map(l => {
        const draft = drafts[l._id];
        const selected = draft ? (draft.marketingOnly ?? l.automaticMatch) : l.marketingOnly;
        return <div key={l._id} data-marketing-listing={l._id} className={`flex min-w-0 flex-col overflow-hidden rounded-xl border transition ${selected ? "border-amber-500/60 bg-amber-500/[.06]" : "border-white/10 bg-white/[0.02]"}`}>
          <label className="flex flex-1 cursor-pointer flex-col p-4 hover:bg-white/[.04]">
            <SmartImage fit="contain" src={l.heroImage} alt={l.title} className="mb-4 aspect-[4/3] w-full rounded-lg bg-black/30" imgClassName="!object-contain" />
            <span className="mb-3 block break-words text-sm font-medium text-white/85">{l.title}</span>
            <span className="mb-4 block text-xs text-white/45">{l.category} · {l.source === "admin" ? "Manual choice" : "Automatic"}{!l.active ? " · Inactive listing" : ""}{draft ? " · Unsaved" : ""}</span>
            <span className="mt-auto flex items-center gap-3">
            <input data-testid="marketing-toggle" type="checkbox" aria-label={`Marketing only: ${l.title}`} checked={selected} disabled={storageLocked || busy || !!pending || conflictedIds.has(l._id)} onChange={e => changeDraft(l._id, { marketingOnly: e.target.checked, expectedUpdatedAt: draft ? draft.expectedUpdatedAt : l.updatedAt })} className="mt-1 h-5 w-5 shrink-0 accent-[#ff7a00]" />
              <span className={`rounded-full px-3 py-1 text-xs ${selected ? "bg-amber-500/10 text-amber-300" : "bg-white/5 text-white/45"}`}>{selected ? "Marketing only" : "Not marketing only"}</span>
            </span>
          </label>
          {l.source === "admin" && <button disabled={storageLocked || busy || !!pending || conflictedIds.has(l._id)} onClick={() => changeDraft(l._id, { marketingOnly: null, expectedUpdatedAt: draft ? draft.expectedUpdatedAt : l.updatedAt })} className="border-t border-white/10 p-3 text-xs text-white/55 underline">Use automatic tagging</button>}
        </div>;
      })}
      {!visible.length && <p className="p-4 text-sm text-white/45">No listings match this search.</p>}
    </div>
  </section>;
}
