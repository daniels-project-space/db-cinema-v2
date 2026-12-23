"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { validAdminGafferRemovalDraft } from "../../../shared/adminGafferRemovalDraft";
import { adminGafferRefundLineIdentity } from "../../../shared/adminGafferRefundDraft";
import { useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { SmartImage } from "@/components/SmartImage";
import { equipmentChangeLineLabels, equipmentChangeLinesKey, type EquipmentChangeLine } from "./equipmentChangeLine";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";

type ListingImages = { heroImage?: string | null; imageSources?: string[] };
type Replacement = { id: string; title: string } & ListingImages;
type RentalLine = EquipmentChangeLine & ListingImages;
type ChangeAction = "replace" | "remove";
type StagedChange = { lineIndex: number; action: ChangeAction; replacement?: Replacement };
type ProposalChange =
  | { lineIndex: number; action: "replace"; newListingId: string }
  | { lineIndex: number; action: "remove" };
type LineRentalTotal = { lineIndex: number; action: ChangeAction; oldTitle: string; newTitle: string | null; oldTotalPence: number; newTotalPence: number };
type Review = {
  linesKey: string;
  snapshot: string;
  requestId: string;
  linkedChangeRequestId?: string;
  deltaPence: number;
  creditPence: number;
  lineRentalTotals: LineRentalTotal[];
  changes: ProposalChange[];
  rows: StagedChange[];
  singleReplacement: boolean;
};

function imageList(item?: ListingImages | null) {
  return item?.imageSources?.length ? item.imageSources : item?.heroImage ? [item.heroImage] : [];
}

function ListingPhoto({ title, quantity, images, label }: { title: string; quantity: number; images: string[]; label: string }) {
  return <figure className="min-w-0 flex-1">
    <figcaption className="mb-1 text-[9px] font-medium uppercase tracking-[0.14em] text-white/45">{label}</figcaption>
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-black/25">
      <SmartImage fit="contain" src={images[0]} fallbackSources={images.slice(1)} alt={`${title} listing photo`} className="h-[66px] w-full object-contain sm:h-[78px]" />
    </div>
    <p className="mt-1.5 line-clamp-2 min-h-8 break-words text-[10px] font-medium leading-4 text-white/80">{quantity} × {title}</p>
  </figure>;
}

function ChangePair({ current, replacement, quantity, action = "replace" }: { current: RentalLine; replacement?: Replacement; quantity: number; action?: ChangeAction }) {
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_22px_minmax(0,1fr)] items-center gap-2 rounded-2xl border border-white/[0.08] bg-black/20 p-2.5 sm:gap-3 sm:p-3">
    <ListingPhoto title={current.title} quantity={quantity} images={imageList(current)} label="Current" />
    <span aria-hidden="true" className={`grid h-7 w-7 place-items-center rounded-full border text-sm ${action === "remove" ? "border-rose-200/15 bg-rose-200/[0.04] text-rose-100/70" : "border-[#d8ae7a]/20 bg-[#d8ae7a]/[0.08] text-[#e5bd91]"}`}>{action === "remove" ? "−" : "→"}</span>
    {replacement ? <ListingPhoto title={replacement.title} quantity={quantity} images={imageList(replacement)} label="New" /> : <div className="flex min-h-[103px] min-w-0 flex-1 flex-col justify-center rounded-xl border border-rose-200/10 bg-rose-200/[0.025] px-2.5 sm:min-h-[119px]">
      <span className="text-[9px] font-medium uppercase tracking-[0.14em] text-rose-100/50">Change</span>
      <span className="mt-1 text-[11px] font-medium text-white/75">Remove from rental</span>
      <span className="mt-1 text-[9px] leading-3 text-white/40">{quantity} item{quantity === 1 ? "" : "s"} · stock released after settlement</span>
    </div>}
  </div>;
}

function AmountSummary({ deltaPence }: { deltaPence: number }) {
  const title = deltaPence > 0 ? "Additional amount due" : deltaPence < 0 ? "Refund to original payment methods" : "No card difference";
  const amount = deltaPence === 0 ? formatGbp(0) : `${deltaPence > 0 ? "+" : "−"}${formatGbp(Math.abs(deltaPence) / 100)}`;
  return <div className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-[#d8ae7a]/20 bg-[#d8ae7a]/[0.06] px-3 py-2.5">
    <div className="min-w-0"><p className="text-[9px] font-semibold uppercase tracking-[0.13em] text-white/50">Whole-basket difference</p><p className="mt-0.5 text-[10px] text-white/75">{title}</p></div>
    <strong className="shrink-0 text-lg font-semibold tabular-nums text-[#f3d0a2]">{amount}</strong>
  </div>;
}

function LineRentalTotals({ rows }: { rows?: LineRentalTotal[] }) {
  if (!rows?.length) return null;
  return <div className="mt-2 rounded-xl border border-white/[0.07] bg-black/15 px-2.5 py-2" data-testid="equipment-line-rental-totals">
    <p className="text-[9px] font-medium uppercase tracking-[0.12em] text-white/45">Item rental totals · before shared discounts and credits</p>
    <div className="mt-1.5 grid gap-1">{rows.map(row => <div key={`${row.lineIndex}:${row.action}`} className="flex min-w-0 items-center justify-between gap-3 text-[10px]">
      <span className="min-w-0 truncate text-white/60">{row.oldTitle}{row.action === "remove" ? " · removed" : row.newTitle && row.newTitle !== row.oldTitle ? ` → ${row.newTitle}` : ""}</span>
      <span className="shrink-0 tabular-nums text-white/80">{formatGbp(row.oldTotalPence / 100)} → {formatGbp(row.newTotalPence / 100)}</span>
    </div>)}</div>
    <p className="mt-1.5 text-[9px] leading-3 text-white/40">The amount covers the full basket change, not each item separately.</p>
  </div>;
}

type ItemChangeQuoteRequest = { requestId: string; lineIndexes: number[]; requestedAlternative?: Replacement };
export function RentalSwapProposal({ token, bookingId, items, itemChangeRequest, onItemChangeQuoteSent }: { token: string; bookingId: string; items: RentalLine[]; itemChangeRequest?: ItemChangeQuoteRequest | null; onItemChangeQuoteSent?: () => void }) {
  const [readinessAttempt, refreshReadiness] = useState(0);
  const [selectionAttempt, refreshSelection] = useState(0);
  const [basketAttempt, refreshBasket] = useState(0);
  const readiness = useOptionalConvexQuery(api.rentalSwapState.readiness, {
    token, ...(readinessAttempt ? { readAttempt: readinessAttempt } : {}),
  });
  const ready = readiness.data;
  const readinessTimedOut = useChatReadTimeout(ready === undefined && !readiness.failed ? String(readinessAttempt) : null);
  const [open, setOpen] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [requestedQuote, setRequestedQuote] = useState<ItemChangeQuoteRequest | null>(null);
  const [lineIndex, setLineIndex] = useState("");
  const [action, setAction] = useState<ChangeAction>("replace");
  const [search, setSearch] = useState("");
  const [replacement, setReplacement] = useState<Replacement | null>(null);
  const [staged, setStaged] = useState<StagedChange[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const sendInFlight = useRef(false);
  const latestSend = useRef(0);
  const currentReview = useRef<string | null>(null);
  useEffect(() => () => { latestSend.current++; }, []);
  const itemChangeRequestId = itemChangeRequest?.requestId;
  const requestedLineKey = itemChangeRequest?.lineIndexes.join(",") ?? "";
  const suggestedId = itemChangeRequest?.requestedAlternative?.id;
  const suggestedTitle = itemChangeRequest?.requestedAlternative?.title;
  const currentLinesKey = equipmentChangeLinesKey(items);
  currentReview.current = review?.linesKey === currentLinesKey ? review.requestId : null;
  const itemLabels = equipmentChangeLineLabels(items);
  useEffect(() => {
    const element = detailsRef.current;
    if (!element) return;
    function prepareRemoval(event: Event) {
      const draft = (event as CustomEvent<unknown>).detail;
      if (!validAdminGafferRemovalDraft(draft) || open || busy || staged.length || review) {
        event.preventDefault();
        return;
      }
      const line = items[draft.index];
      if (!line || adminGafferRefundLineIdentity(line, draft.index) !== draft.identity ||
          line.title.trim().slice(0, 120) !== draft.title) {
        event.preventDefault();
        setMessage("The rental items changed. Select the current item before quoting.");
        setOpen(true);
        return;
      }
      setOpen(true);
      setLineIndex(String(draft.index));
      setAction(draft.action === "replace" ? "replace" : "remove");
      setReplacement(null);
      setSearch("");
      setMessage("");
    }
    element.addEventListener("admin-gaffer-removal-draft", prepareRemoval);
    return () => element.removeEventListener("admin-gaffer-removal-draft", prepareRemoval);
  }, [items, open, busy, staged.length, review]);

  const previousLinesKey = useRef(currentLinesKey);
  const invalidatedRequestId = useRef<string | null>(null);

  useEffect(() => {
    if (previousLinesKey.current === currentLinesKey) return;
    previousLinesKey.current = currentLinesKey;
    invalidatedRequestId.current = itemChangeRequestId ?? null;
    onItemChangeQuoteSent?.();
    setRequestedQuote(null);
    setLineIndex("");
    setAction("replace");
    setReplacement(null);
    setSearch("");
    setStaged([]);
    setReview(null);
    setUnconfirmed(false);
    setMessage("The rental items changed. Review the current kit before sending a new quote.");
  }, [currentLinesKey, itemChangeRequestId, onItemChangeQuoteSent]);

  useEffect(() => {
    if (!itemChangeRequestId || !requestedLineKey) { invalidatedRequestId.current = null; return; }
    if (invalidatedRequestId.current === itemChangeRequestId) return;
    const requestedIndexes = requestedLineKey.split(",").map(Number);
    const firstLineIndex = requestedIndexes[0];
    if (requestedIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= items.length)) {
      setRequestedQuote(null);
      setOpen(false);
      setLineIndex("");
      setStaged([]);
      setReview(null);
      setMessage("The renter’s selected items are no longer in this booking. Review the current kit before quoting.");
      return;
    }
    const suggested = requestedIndexes.length === 1 && suggestedId && suggestedTitle ? { id: suggestedId, title: suggestedTitle } : null;
    setRequestedQuote({ requestId: itemChangeRequestId, lineIndexes: requestedIndexes, ...(suggested ? { requestedAlternative: suggested } : {}) });
    setOpen(true);
    setLineIndex(String(firstLineIndex));
    setAction("replace");
    setReplacement(suggested);
    setStaged([]);
    setReview(null);
    setUnconfirmed(false);
    setSearch("");
    setMessage("");
  }, [itemChangeRequestId, requestedLineKey, currentLinesKey, suggestedId, suggestedTitle]);

  const catalog = usePaginatedQuery(
    api.catalog.adminListListings,
    ready && open && action === "replace" && search.trim().length >= 2 ? { token, search: search.trim() } : "skip",
    { initialNumItems: 20 },
  );
  const basketEdits = useMemo<ProposalChange[]>(() => staged.map(change => change.action === "remove"
    ? { lineIndex: change.lineIndex, action: "remove" }
    : { lineIndex: change.lineIndex, action: "replace", newListingId: change.replacement!.id }), [staged]);
  const selectedLineForPreview = lineIndex === "" ? undefined : items[Number(lineIndex)];
  const selectedChangesForPreview: ProposalChange[] = selectedLineForPreview && (action === "remove" || replacement)
    ? action === "remove" ? [{ lineIndex: Number(lineIndex), action: "remove" }] : [{ lineIndex: Number(lineIndex), action: "replace", newListingId: replacement!.id }]
    : [];
  const candidateBasketEdits = [...basketEdits, ...selectedChangesForPreview];
  const single = useOptionalConvexQuery(
    api.rentalSwapState.previewForAdmin,
    ready && open && staged.length === 0 && action === "replace" && lineIndex !== "" && replacement
      ? { token, bookingId: bookingId as never, lineIndex: Number(lineIndex), newListingId: replacement.id as never, ...(selectionAttempt ? { readAttempt: selectionAttempt } : {}) }
      : "skip",
  );
  const singleRemovalEdits: ProposalChange[] = lineIndex === "" ? [] : [{ lineIndex: Number(lineIndex), action: "remove" }];
  const removal = useOptionalConvexQuery(
    api.rentalSwapState.previewBasketForAdmin,
    ready && open && staged.length === 0 && action === "remove" && lineIndex !== ""
      ? { token, bookingId: bookingId as never, changes: singleRemovalEdits as never, ...(selectionAttempt ? { readAttempt: selectionAttempt } : {}) }
      : "skip",
  );
  const candidateBasket = useOptionalConvexQuery(
    api.rentalSwapState.previewBasketForAdmin,
    ready && open && staged.length > 0 && selectedLineForPreview && selectedChangesForPreview.length === 1
      ? { token, bookingId: bookingId as never, changes: candidateBasketEdits as never, ...(selectionAttempt ? { readAttempt: selectionAttempt } : {}) }
      : "skip",
  );
  const basket = useOptionalConvexQuery(
    api.rentalSwapState.previewBasketForAdmin,
    ready && open && staged.length > 0
      ? { token, bookingId: bookingId as never, changes: basketEdits as never, ...(basketAttempt ? { readAttempt: basketAttempt } : {}) }
      : "skip",
  );
  const propose = useMutation(api.rentalSwapState.propose);
  const proposeBasket = useMutation(api.rentalSwapState.proposeBasket);
  const selection = staged.length > 0 ? candidateBasket : action === "remove" ? removal : single;
  const selectionWaiting = !!ready && open && !review && selectedChangesForPreview.length > 0;
  const selectionTimedOut = useChatReadTimeout(selectionWaiting && selection.data === undefined && !selection.failed
    ? JSON.stringify([bookingId, candidateBasketEdits, selectionAttempt]) : null);
  const basketTimedOut = useChatReadTimeout(ready && open && !review && staged.length > 0 && basket.data === undefined && !basket.failed
    ? JSON.stringify([bookingId, basketEdits, basketAttempt]) : null);
  const selectionUnavailable = selection.failed || selectionTimedOut || selection.data === null;
  const basketUnavailable = basket.failed || basketTimedOut || basket.data === null;

  if (readiness.failed || readinessTimedOut) return <section aria-label="Equipment change status" data-testid="admin-equipment-change" tabIndex={-1} className="mt-3 rounded-xl border border-amber-200/20 p-3 text-xs">
    <p role="status">Couldn’t load equipment change controls.</p>
    <button type="button" className="min-h-11 text-amber-100" onClick={() => refreshReadiness(attempt => attempt + 1)}>Reload equipment controls</button>
  </section>;
  if (ready === undefined) return <p role="status" className="mt-3 text-xs text-white/55">Checking equipment changes…</p>;
  if (!ready) return <section aria-label="Equipment changes unavailable" className="mt-3 rounded-2xl border border-white/10 bg-white/[0.025] p-3 text-sm text-white/70">
    <p className="font-medium text-white/85">Changes paused</p>
    <p className="mt-1 text-xs leading-4 text-white/55">Stock checks aren’t ready. No proposal was sent.</p>
  </section>;

  const usedLines = new Set(staged.map(change => change.lineIndex));
  const selectedLine = lineIndex === "" ? undefined : items[Number(lineIndex)];
  const stagedRows = staged.map(change => ({ ...change, current: items[change.lineIndex], quantity: items[change.lineIndex]?.qty ?? 1 }));
  const selectedRows: StagedChange[] = selectedLine ? [{ lineIndex: Number(lineIndex), action, ...(action === "replace" && replacement ? { replacement } : {}) }] : [];
  const selectedChanges: ProposalChange[] = selectedLine && (action === "remove" || replacement)
    ? action === "remove" ? [{ lineIndex: Number(lineIndex), action: "remove" }] : [{ lineIndex: Number(lineIndex), action: "replace", newListingId: replacement!.id }]
    : [];
  const currentPreview = selectionUnavailable ? undefined : selection.data;
  const singlePreview = currentPreview && "oldLine" in currentPreview ? currentPreview : null;
  const removalPreview = currentPreview;
  const basketPreview = basketUnavailable ? undefined : basket.data;

  const addCurrent = () => {
    const index = Number(lineIndex);
    if (lineIndex === "" || usedLines.has(index) || action === "replace" && !replacement || staged.length >= 16 || !currentPreview?.ok) return;
    setStaged(current => [...current, { lineIndex: index, action, ...(action === "replace" && replacement ? { replacement } : {}) }]);
    const nextRequestedIndex = requestedQuote?.lineIndexes.find(requestedIndex => requestedIndex !== index && !usedLines.has(requestedIndex) && Number.isSafeInteger(requestedIndex) && requestedIndex >= 0 && requestedIndex < items.length);
    setLineIndex(nextRequestedIndex === undefined ? "" : String(nextRequestedIndex)); setReplacement(null); setSearch(""); setAction("replace"); setReview(null); setMessage("");
  };
  const startReview = (value: any, changes: ProposalChange[], rows: StagedChange[], singleReplacement = false) => {
    setUnconfirmed(false);
    setReview({
      linesKey: currentLinesKey,
      snapshot: value.quoteSnapshot,
      requestId: crypto.randomUUID(),
      ...(requestedQuote ? { linkedChangeRequestId: requestedQuote.requestId } : {}),
      deltaPence: value.quote.deltaPence,
      creditPence: value.quote.restore.reduce((sum: number, item: any) => sum + item.amountPence, 0),
      lineRentalTotals: value.lineRentalTotals ?? [],
      changes,
      rows,
      singleReplacement,
    });
  };
  const restoredCredit = (quote: any) => quote.restore.reduce((sum: number, item: any) => sum + item.amountPence, 0);

  async function sendProposal(draft: Review) {
    if (sendInFlight.current || currentReview.current !== draft.requestId) return;
    sendInFlight.current = true;
    const attempt = ++latestSend.current;
    const stillCurrent = () => latestSend.current === attempt && currentReview.current === draft.requestId;
    function showReceipt(id: unknown) {
      if (!stillCurrent() || typeof id !== "string" || !id) return false;
      setMessage("Equipment change sent to the renter's conversation.");
      setUnconfirmed(false); setReview(null); setReplacement(null); setStaged([]);
      setSearch(""); setLineIndex(""); setAction("replace"); setRequestedQuote(null);
      onItemChangeQuoteSent?.();
      return true;
    }
    setBusy(true); setMessage("");
    try {
      const request = draft.singleReplacement && draft.changes[0]?.action === "replace"
        ? propose({ token, bookingId: bookingId as never, ...draft.changes[0], requestId: draft.requestId, linkedChangeRequestId: draft.linkedChangeRequestId, quoteSnapshot: draft.snapshot, confirmed: true } as never)
        : proposeBasket({ token, bookingId: bookingId as never, changes: draft.changes as never, requestId: draft.requestId, linkedChangeRequestId: draft.linkedChangeRequestId, quoteSnapshot: draft.snapshot, confirmed: true } as never);
      try {
        const id = await withActionDeadline(request, "Equipment proposal timed out");
        if (stillCurrent() && !showReceipt(id)) throw Error("Equipment proposal receipt unavailable");
      } catch (failure) {
        void request.then(showReceipt, () => {});
        throw failure;
      }
    } catch (error) {
      if (!stillCurrent()) return;
      const detail = error instanceof Error ? error.message : "";
      const uncertain = !detail || /receipt unavailable|failed to fetch|network\s*(?:error|request failed)|connection (?:was )?lost|timed?\s*out|load failed/i.test(detail);
      setUnconfirmed(uncertain);
      setMessage(uncertain
        ? "We couldn’t confirm whether the proposal was sent. Check the rental chat before retrying, and keep the same quote details."
        : detail);
    } finally {
      sendInFlight.current = false;
      setBusy(false);
    }
  }

  return <details ref={detailsRef} data-testid="admin-equipment-change" tabIndex={-1} open={open} className="group mt-3 w-full max-w-[680px] overflow-hidden rounded-[18px] border border-white/[0.1] bg-[linear-gradient(145deg,rgba(52,43,32,.60),rgba(25,26,26,.96)_55%,rgba(18,19,19,.98))] text-sm shadow-[0_14px_35px_rgba(0,0,0,.24)] backdrop-blur-xl" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3 marker:hidden sm:p-3.5">
      <span className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-[#d8ae7a]/25 bg-[#d8ae7a]/[0.09] text-base text-[#e5bd91]">↔</span>
        <span className="min-w-0"><span className="block text-[12px] font-semibold text-[#f3e7d8]">Equipment change</span><span className="mt-0.5 block text-[10px] text-white/45">Replace or remove items</span></span>
      </span>
      <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/10 text-white/60 transition-transform group-open:rotate-180">⌄</span>
    </summary>
    <div className="border-t border-white/[0.08] p-3 sm:p-3.5">
      {requestedQuote && <p role="status" data-testid="equipment-change-request-context" className="mb-3 rounded-xl border border-[#d8ae7a]/20 bg-[#d8ae7a]/[.06] px-3 py-2 text-[10px] leading-4 text-[#ead0ae]">Renter selected {requestedQuote.lineIndexes.length} item{requestedQuote.lineIndexes.length === 1 ? "" : "s"}; confirm the live quote below.</p>}
      {!review && <p className="mb-3 text-[10px] leading-4 text-white/55">The quote shows availability, the price difference and any credit to restore. The renter accepts before the rental changes.</p>}

      {staged.length > 0 && !review && <div className="mb-3 rounded-2xl border border-white/[0.08] bg-black/15 p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2"><p className="text-[10px] font-semibold text-[#ead0ae]">{staged.length === 1 ? "Equipment change" : "Combined change"} <span className="text-white/45">· {staged.length} {staged.length === 1 ? "item" : "items"}</span></p><span className="text-[9px] uppercase tracking-[0.12em] text-white/40">Draft</span></div>
        <div className="grid gap-2">{stagedRows.map(row => row.current && <div key={`${row.lineIndex}:${row.action}:${row.replacement?.id ?? "removed"}`} className="space-y-1.5">
          <ChangePair current={row.current} replacement={row.replacement} action={row.action} quantity={row.quantity} />
          <button type="button" disabled={busy} aria-label={`Remove ${row.action === "remove" ? row.current.title : row.replacement?.title ?? "replacement"} from draft`} onClick={() => { setStaged(current => current.filter(change => change.lineIndex !== row.lineIndex)); setReview(null); }} className="rounded-lg px-2 py-1 text-[10px] text-white/55 underline decoration-white/20 underline-offset-2 hover:text-white/85 disabled:opacity-40">Remove from draft</button>
        </div>)}</div>
        {staged.length < 16 && <p className="mt-1 text-[10px] text-white/45">Select another item to add a change.</p>}
      </div>}

      <label hidden={!!review} className="block text-[10px] font-medium text-white/70">Change type
        <select aria-label="Equipment change type" value={action} disabled={busy} onChange={event => { setAction(event.target.value as ChangeAction); setReplacement(null); setSearch(""); setReview(null); setMessage(""); }} className="input mt-1.5 w-full rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-xs text-white">
          <option value="replace">Replace item</option><option value="remove">Remove item</option>
        </select>
      </label>
      <label hidden={!!review} className="mt-3 block text-[10px] font-medium text-white/70">Item to change
        <select aria-label="Item to change" value={lineIndex} disabled={busy || staged.length >= 16} onChange={event => { setLineIndex(event.target.value); setReplacement(null); setReview(null); setMessage(""); }} className="input mt-1.5 min-w-0 w-full rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-xs text-white">
          <option value="">Select an item</option>{items.map((item, index) => <option key={item.lineInstanceId ?? `${item.listingId}:${index}`} value={index} disabled={usedLines.has(index)}>{itemLabels[index]}</option>)}
        </select>
        {selectedLine && <span className="mt-1 block text-[10px] leading-4 text-white/65 [overflow-wrap:anywhere]">{itemLabels[Number(lineIndex)]}</span>}
      </label>

      {action === "replace" && <label hidden={!!review} className="mt-3 block text-[10px] font-medium text-white/70">Find replacement
        <input aria-label="Search replacement equipment" value={search} disabled={busy} onChange={event => { setSearch(event.target.value); setReplacement(null); setReview(null); setMessage(""); }} className="input mt-1.5 w-full rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-xs text-white placeholder:text-white/35" placeholder="Type at least 2 letters" />
      </label>}

      {open && action === "replace" && search.trim().length >= 2 && !review && <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-white/[0.08] bg-black/15 p-1.5">
        {catalog.results.filter(item => !item.displayOnly).map(item => <button data-testid={`swap-catalog-result-${item._id}`} type="button" key={item._id} disabled={busy} aria-pressed={replacement?.id === item._id} onClick={() => { setReplacement({ id: item._id, title: item.title, heroImage: item.heroImage, imageSources: item.imageSources }); setReview(null); setMessage(""); }} className={`flex w-full min-w-0 items-center gap-2.5 rounded-xl border p-2 text-left transition ${replacement?.id === item._id ? "border-[#d8ae7a]/50 bg-[#d8ae7a]/[0.08]" : "border-white/[0.06] bg-white/[0.015] hover:border-white/20"}`}>
          <SmartImage fit="contain" src={imageList(item)[0]} fallbackSources={imageList(item).slice(1)} alt={`${item.title} listing photo`} className="h-10 w-12 shrink-0 rounded-lg border border-white/[0.08] bg-black/25 object-contain" />
          <span className="min-w-0 flex-1 truncate text-[10px] text-white/80">{item.title}</span><span aria-hidden="true" className="text-xs text-[#e5bd91]">{replacement?.id === item._id ? "✓" : "＋"}</span>
        </button>)}
        {catalog.status === "CanLoadMore" && <button type="button" onClick={() => catalog.loadMore(20)} className="w-full rounded-lg py-2 text-[10px] text-white/65 hover:bg-white/[0.04]">Load more results</button>}
        {catalog.status === "Exhausted" && catalog.results.filter(item => !item.displayOnly).length === 0 && <p className="p-2 text-[10px] text-white/50">No matching equipment found.</p>}
      </div>}

      {selectedLine && !review && (action === "remove" || replacement) && <div className="mt-3 flex flex-wrap items-center gap-2">
        {selectionUnavailable ? <><span role="status" className="text-[10px] text-amber-100">Couldn’t check stock and price.</span><button type="button" className="min-h-11 text-xs text-amber-100 underline" onClick={() => refreshSelection(attempt => attempt + 1)}>Retry item quote</button></> : currentPreview === undefined || currentPreview === null ? <span role="status" className="text-[10px] text-white/50">Checking stock and price…</span> : currentPreview.ok ? <span role="status" className="text-[10px] text-emerald-200/80">Available to quote</span> : <span role="status" className="text-[10px] text-amber-100/80">{currentPreview.error}</span>}
        <button type="button" disabled={busy || !currentPreview?.ok || usedLines.has(Number(lineIndex)) || staged.length >= 16} onClick={addCurrent} className="rounded-xl border border-white/15 bg-white/[0.035] px-3 py-2 text-[10px] font-medium text-white/75 hover:border-white/25 disabled:opacity-40">Add change to draft</button>
        {staged.length === 0 && <span className="text-[10px] text-white/40">or review this item alone</span>}
      </div>}

      {staged.length === 0 && action === "replace" && selectedLine && replacement && !review && <div className="mt-3 rounded-2xl border border-white/[0.08] bg-black/15 p-2.5">
        {singlePreview === undefined || singlePreview === null || !singlePreview.ok ? null : <>
          <ChangePair current={selectedLine} replacement={replacement} quantity={singlePreview.oldLine.qty} />
          <div className="mt-2.5"><AmountSummary deltaPence={singlePreview.quote.deltaPence} /></div>
          <LineRentalTotals rows={singlePreview.lineRentalTotals} />
          {restoredCredit(singlePreview.quote) > 0 && <p className="mt-1.5 text-[10px] text-white/55">Credit to restore after settlement · {formatGbp(restoredCredit(singlePreview.quote) / 100)}</p>}
          <button type="button" disabled={busy} onClick={() => startReview(singlePreview, selectedChanges, selectedRows, true)} className="mt-2.5 min-h-9 w-full rounded-xl border border-[#d8ae7a]/30 bg-[#d8ae7a]/[0.08] px-3 py-2 text-[10px] font-semibold text-[#f0d0a7] hover:bg-[#d8ae7a]/[0.14]">Review replacement proposal</button>
        </>}
      </div>}

      {staged.length === 0 && action === "remove" && selectedLine && !review && <div className="mt-3 rounded-2xl border border-white/[0.08] bg-black/15 p-2.5">
        {removalPreview === undefined || removalPreview === null || !removalPreview.ok ? null : <>
          <ChangePair current={selectedLine} action="remove" quantity={selectedLine.qty} />
          <div className="mt-2.5"><AmountSummary deltaPence={removalPreview.quote.deltaPence} /></div>
          <LineRentalTotals rows={removalPreview.lineRentalTotals} />
          {restoredCredit(removalPreview.quote) > 0 && <p className="mt-1.5 text-[10px] text-white/55">Credit to restore after settlement · {formatGbp(restoredCredit(removalPreview.quote) / 100)}</p>}
          <button type="button" disabled={busy} onClick={() => startReview(removalPreview, selectedChanges, selectedRows)} className="mt-2.5 min-h-9 w-full rounded-xl border border-[#d8ae7a]/30 bg-[#d8ae7a]/[0.08] px-3 py-2 text-[10px] font-semibold text-[#f0d0a7] hover:bg-[#d8ae7a]/[0.14]">Review removal proposal</button>
        </>}
      </div>}

      {staged.length > 0 && !review && <div className="mt-3 rounded-2xl border border-white/[0.08] bg-black/15 p-2.5">
        {basketUnavailable ? <><p role="status" className="text-[10px] text-amber-100">Couldn’t price the draft.</p><button type="button" className="min-h-11 text-xs text-amber-100 underline" onClick={() => refreshBasket(attempt => attempt + 1)}>Retry draft quote</button></> : basketPreview === undefined || basketPreview === null ? <p role="status" className="text-[10px] text-white/55">Checking availability and price…</p> : !basketPreview.ok ? <p role="status" className="text-[10px] leading-4 text-amber-100">{basketPreview.error}</p> : <>
          <AmountSummary deltaPence={basketPreview.quote.deltaPence} />
          <LineRentalTotals rows={basketPreview.lineRentalTotals} />
          {restoredCredit(basketPreview.quote) > 0 && <p className="mt-1.5 text-[10px] text-white/55">Credit to restore after settlement · {formatGbp(restoredCredit(basketPreview.quote) / 100)}</p>}
          <button type="button" disabled={busy} onClick={() => startReview(basketPreview, basketEdits, stagedRows)} className="mt-2.5 min-h-9 w-full rounded-xl border border-[#d8ae7a]/30 bg-[#d8ae7a]/[0.08] px-3 py-2 text-[10px] font-semibold text-[#f0d0a7] hover:bg-[#d8ae7a]/[0.14]">Review proposal</button>
        </>}
      </div>}

      {review?.linesKey === currentLinesKey && <div role="region" aria-label="Confirm equipment change" data-testid="admin-equipment-change-confirm" className="mt-3 rounded-2xl border border-[#d8ae7a]/25 bg-[linear-gradient(145deg,rgba(48,39,29,.55),rgba(16,17,17,.82))] p-2.5 shadow-[0_10px_30px_rgba(0,0,0,.2)] sm:p-3">
        <div className="flex items-center justify-between gap-2"><div><p className="text-[9px] font-semibold uppercase tracking-[0.15em] text-[#d8b28a]/65">Final check</p><h4 className="mt-0.5 text-xs font-semibold text-[#f7ebdc]">Send proposal to renter?</h4></div><span className="rounded-full border border-[#d8ae7a]/20 bg-[#d8ae7a]/[0.06] px-2 py-1 text-[9px] text-[#ebc89f]">Renter approval</span></div>
        <div className="mt-2.5 grid gap-2">{review.rows.map(row => {
          const current = items[row.lineIndex];
          return current ? <div key={`${row.lineIndex}:${row.action}:${row.replacement?.id ?? "removed"}`}>
            <p className="mb-1 text-[10px] text-white/65 [overflow-wrap:anywhere]">{itemLabels[row.lineIndex]}</p>
            <ChangePair current={current} replacement={row.replacement} action={row.action} quantity={current.qty} />
          </div> : null;
        })}</div>
        <div className="mt-2.5"><AmountSummary deltaPence={review.deltaPence} /></div>
        <LineRentalTotals rows={review.lineRentalTotals} />
        {review.creditPence > 0 && <p className="mt-1.5 text-[10px] text-white/55">Credit to restore after settlement · {formatGbp(review.creditPence / 100)}</p>}
        <details className="mt-2.5 rounded-xl border border-white/[0.08] bg-black/15 px-2.5 py-2 text-[10px] text-white/65">
          <summary className="cursor-pointer list-none font-medium text-white/75">Before sending <span aria-hidden="true" className="float-right text-white/40">⌄</span></summary>
          <p className="mt-2 leading-4">The renter accepts first. Payment or refund and stock update follow the same settlement; refunds can require approval or take time.</p>
        </details>
        <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
          <button type="button" disabled={busy || unconfirmed} onClick={() => setReview(null)} className="min-h-11 rounded-xl border border-white/10 px-3 py-2 text-[10px] text-white/65 hover:bg-white/[0.04] disabled:opacity-40">Edit equipment change</button>
          <button type="button" disabled={busy} onClick={() => void sendProposal(review)} className="min-h-11 flex-1 rounded-xl border border-[#e3c39e]/45 bg-[linear-gradient(130deg,#d9b084,#bd8a65)] px-3 py-2 text-[10px] font-semibold text-[#21180f] shadow-[0_7px_16px_rgba(169,119,78,.15)] hover:brightness-110 disabled:opacity-40">{busy ? "Sending…" : unconfirmed ? "Retry same proposal" : "Send proposal to renter"}</button>
        </div>
      </div>}
      {message && <p role="status" className="mt-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-[10px] leading-4 text-white/75">{message}</p>}
    </div>
  </details>;
}
