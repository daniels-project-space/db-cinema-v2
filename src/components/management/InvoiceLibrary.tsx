"use client";
import { SmartImage } from "@/components/SmartImage";
import { phoneDialTarget } from "../../../shared/checkoutPhone";
import { useEffect, useRef, useState } from "react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { useQueries, type RequestForQueries } from "convex/react";
import { makeFunctionReference } from "convex/server";
import type { PriceAdjustmentInvoice, PriceAdjustmentInvoiceSummary } from "../../../shared/priceAdjustmentInvoice";
import type { RentalAdditionInvoice, RentalAdditionInvoiceSummary } from "../../../shared/rentalAdditionInvoice";
import type { RentalExtensionInvoice, RentalExtensionInvoiceSummary } from "../../../shared/rentalExtensionInvoice";
import { api } from "@cvx/_generated/api";
import { formatGbp } from "@/lib/pricing";
import { fmtDateYear } from "@/lib/bookingDisplay";
import { fetchRentalDocument } from "@/lib/fetchRentalDocument";
import styles from "./InvoiceLibrary.module.css";

type Rental = { _id: string; at: number; status: string; total: number; receiptTotal?: number; priceAdjustmentDocuments?: PriceAdjustmentInvoiceSummary[]; guestEmail?: string; guestName?: string; hasPayment?: boolean; receiptAvailable?: boolean; hasReturnStatement?: boolean;returnStatementIssuedAt?:number; lineItems: { title: string; start?: number; end?: number }[] };
type DeliveryReceiptSummary = {
  bookingId: string;
  receiptId: string;
  number: string;
  issuedAt: number;
  originalInvoiceNumber?: string | null;
  deliveryLegs: "one_way" | "round_trip" | "collection_only";
  amountPence: number;
  cardPaidPence: number;
  creditAppliedPence: number;
};
type DocumentRow = {
  rental: Rental;
  key: string;
  phase: "receipt" | "return" | "price-adjustment" | "delivery-receipt";
  number: string;
  label: string;
  issuedAt?: number;
  amount?: number;
  adjustmentId?: string;
  additionId?: string;
  additionTitle?: string;
  extensionId?: string;
  extensionTitles?: string;
  deliveryReceipt?: DeliveryReceiptSummary;
};
const adjustmentInvoiceQuery = makeFunctionReference<"query", { bookingId: string; adjustmentId: string; token: string }, PriceAdjustmentInvoice | null>("priceAdjustmentInvoice:priceAdjustmentInvoiceData");
const additionInvoiceSummariesQuery = makeFunctionReference<"query", { bookingIds: string[]; token: string; refreshKey?: number }, RentalAdditionInvoiceSummary[]>("rentalAdditionState:supplementalInvoiceSummaries");
const additionInvoiceQuery = makeFunctionReference<"query", { additionId: string; bookingId: string; token: string }, (RentalAdditionInvoice & { rentalReference?: string; supplierName?: string }) | null>("rentalAdditionState:supplementalInvoiceData");
const extensionInvoiceSummariesQuery = makeFunctionReference<"query", { bookingIds: string[]; token: string; refreshKey?: number }, RentalExtensionInvoiceSummary[]>("rentalExtensions:supplementalInvoiceSummaries");
const extensionInvoiceQuery = makeFunctionReference<"query", { extensionId: string; bookingId: string; token: string }, (RentalExtensionInvoice & { rentalReference?: string; supplierName?: string }) | null>("rentalExtensions:supplementalInvoiceData");
const deliveryReceiptSummariesQuery = makeFunctionReference<"query", { bookingIds: string[]; token: string; refreshKey?: number }, DeliveryReceiptSummary[]>("deliveryInvoice:customerReceiptSummaries");
const deliveryReceiptTitles = {
  one_way: "One-way delivery receipt",
  round_trip: "Delivery and collection receipt",
  collection_only: "Return collection receipt",
} satisfies Record<DeliveryReceiptSummary["deliveryLegs"], string>;
function matchesDocumentFilter(document: DocumentRow, filter: string) {
  return filter === "all" || document.phase === filter ||
    (filter === "price-adjustment" && document.phase === "delivery-receipt");
}
export const RENTAL_INVOICE_PAGE_SIZE = 10;
type InvoiceLine = {title:string;qty:number;start:number;end:number;lineTotal:number};
function compactDate(at:number){return new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"Europe/London"}).format(at);}
function rentalPeriod(lines:Rental["lineItems"]){
  const periods=[...new Set(lines.filter(l=>Number.isFinite(l.start)&&Number.isFinite(l.end)).map(l=>JSON.stringify([l.start,l.end])))];
  if(!periods.length)return "Dates not recorded";
  if(periods.length>1)return `${periods.length} rental periods`;
  const [start,end]=JSON.parse(periods[0]);if(start===end)return compactDate(start);
  const month=new Intl.DateTimeFormat("en-GB",{month:"numeric",year:"numeric",timeZone:"Europe/London"});
  const first=new Intl.DateTimeFormat("en-GB",{day:"numeric",...(month.format(start)===month.format(end)?{}:{month:"short" as const}),timeZone:"Europe/London"}).format(start);
  return `${first}–${compactDate(end)}`;
}
export function InvoiceLibrary({ rentals, token, admin = false, compact = false, hasMore=false, loadingMore=false, onLoadMore }: { rentals: Rental[] | undefined; token: string; admin?: boolean; compact?: boolean; hasMore?: boolean; loadingMore?: boolean; onLoadMore?:()=>void }) {
  const [search, setSearch] = useState(""), [filter, setFilter] = useState("all"), [dateRange,setDateRange]=useState("all");
  const [chosen,setChosen]=useState<{key:string;epoch:number}|null>(null);
  const scope=useRef({token,epoch:0});
  const [preview, setPreview] = useState<{ url: string; name: string; epoch:number } | null>(null), [busy, setBusy] = useState<string | null>(null), [pdfFailure, setPdfFailure] = useState<{ key: string; epoch: number; signIn: boolean } | null>(null);
  const detailPanel=useRef<HTMLElement>(null),selectedButton=useRef<HTMLButtonElement|null>(null);
  const focusAfterClose=useRef<number|null>(null);
  const dialog = useRef<HTMLDialogElement>(null), activeUrl = useRef<string | null>(null), request = useRef(0), controller=useRef<AbortController|null>(null);
  if(scope.current.token!==token){scope.current={token,epoch:scope.current.epoch+1};request.current++;}
  const selected=chosen?.epoch===scope.current.epoch?chosen.key:null,activePreview=preview?.epoch===scope.current.epoch?preview:null;
  const failedDocumentKey = pdfFailure?.epoch === scope.current.epoch ? pdfFailure.key : null;
  useEffect(() => { request.current++; setPreview(null); setChosen(null); setBusy(null); setPdfFailure(null); if (activeUrl.current) URL.revokeObjectURL(activeUrl.current); activeUrl.current = null; return () => { request.current++; controller.current?.abort(); if (activeUrl.current) URL.revokeObjectURL(activeUrl.current); }; }, [token]);
  useEffect(() => { if (activePreview && !dialog.current?.open) dialog.current?.showModal(); else if(!activePreview)dialog.current?.close(); }, [activePreview]);
  const pendingConfirmationRentals = (rentals ?? []).filter(rental =>
    (rental.hasPayment ?? false) && ["pending_payment", "pending_verification"].includes(rental.status),
  ).length;
  const [summaryRetries, setSummaryRetries] = useState<Record<string, number>>({});
  const [retryingDetail, setRetryingDetail] = useState(false);
  const [detailReadAttempt, setDetailReadAttempt] = useState(0);
  useEffect(() => {
    if (retryingDetail) setRetryingDetail(false);
  }, [retryingDetail]);
  // Use stable, independently retriable batches so loading more rentals does
  // not restart the reads for full batches that were already displayed.
  const bookingIds = [...new Set(rentals?.map(rental => rental._id))];
  const summaryQueries: RequestForQueries = {};
  const invoiceSummaryBatchSize = admin ? RENTAL_INVOICE_PAGE_SIZE : 100;
  for (let offset = 0; offset < bookingIds.length; offset += invoiceSummaryBatchSize) {
    const ids = bookingIds.slice(offset, offset + invoiceSummaryBatchSize);
    const kinds = [["addition", additionInvoiceSummariesQuery], ["extension", extensionInvoiceSummariesQuery]] as const;
    for (const [kind, query] of admin ? kinds : [...kinds, ["delivery", deliveryReceiptSummariesQuery] as const]) {
      const key = `${kind}:${offset}`;
      const refreshKey = summaryRetries[key];
      summaryQueries[key] = { query, args: { token, bookingIds: ids, ...(refreshKey ? { refreshKey } : {}) } };
    }
  }
  const summaries = useQueries(summaryQueries);
  const pendingSummaryKeys = Object.keys(summaryQueries).filter(key => summaries[key] === undefined);
  const summariesTimedOut = useChatReadTimeout(pendingSummaryKeys.length
    ? JSON.stringify([scope.current.epoch, pendingSummaryKeys.map(key => summaryQueries[key].args)])
    : null);
  const retryableSummaryKeys = Object.keys(summaryQueries).filter(key =>
    summaries[key] instanceof Error || (summariesTimedOut && summaries[key] === undefined));
  const additionsByBooking = new Map<string, RentalAdditionInvoiceSummary[]>();
  const extensionsByBooking = new Map<string, RentalExtensionInvoiceSummary[]>();
  const deliveriesByBooking = new Map<string, DeliveryReceiptSummary[]>();
  for (const [key, result] of Object.entries(summaries)) {
    if (!Array.isArray(result)) continue;
    if (key.startsWith("addition:")) {
      for (const invoice of result as RentalAdditionInvoiceSummary[]) {
        const invoices = additionsByBooking.get(invoice.bookingId) ?? [];
        invoices.push(invoice);
        additionsByBooking.set(invoice.bookingId, invoices);
      }
    } else if (key.startsWith("extension:")) {
      for (const invoice of result as RentalExtensionInvoiceSummary[]) {
        const invoices = extensionsByBooking.get(invoice.bookingId) ?? [];
        invoices.push(invoice);
        extensionsByBooking.set(invoice.bookingId, invoices);
      }
    } else if (key.startsWith("delivery:")) {
      for (const receipt of result as DeliveryReceiptSummary[]) {
        const receipts = deliveriesByBooking.get(receipt.bookingId) ?? [];
        receipts.push(receipt);
        deliveriesByBooking.set(receipt.bookingId, receipts);
      }
    }
  }
  const documents = (rentals ?? []).flatMap((rental): DocumentRow[] => {
    const paid = rental.hasPayment ?? ["confirmed", "active", "returned"].includes(rental.status);
    const receiptIssued = ["confirmed", "active", "returned"].includes(rental.status) ||
      (rental.status === "cancelled" && typeof rental.receiptTotal === "number");
    const number = `DBC-${rental._id.slice(-8).toUpperCase()}`;
    const rows: DocumentRow[] = [];
    if (rental.receiptAvailable ?? (paid && receiptIssued)) rows.push({ rental, key: `${rental._id}-receipt`, phase: "receipt", number, label: "Rental receipt", issuedAt: rental.at, amount: rental.receiptTotal ?? rental.total });
    if (rental.hasReturnStatement) rows.push({ rental, key: `${rental._id}-return`, phase: "return", number: `${number}-R`, label: "Return settlement", issuedAt: rental.returnStatementIssuedAt });
    for (const invoice of rental.priceAdjustmentDocuments ?? []) {
      rows.push({ rental, key: `${rental._id}-${invoice.adjustmentId}`, phase: "price-adjustment", number: invoice.number,
        label: "Supplementary invoice", issuedAt: invoice.issuedAt, amount: invoice.amountPence / 100, adjustmentId: invoice.adjustmentId });
    }
    for (const invoice of additionsByBooking.get(rental._id) ?? []) {
      rows.push({ rental, key: `${rental._id}-${invoice.additionId}`, phase: "price-adjustment", number: invoice.number,
        label: "Supplementary invoice", issuedAt: invoice.issuedAt, amount: invoice.totalDuePence / 100,
        additionId: invoice.additionId, additionTitle: invoice.title });
    }
    for (const invoice of extensionsByBooking.get(rental._id) ?? []) {
      rows.push({ rental, key: `${rental._id}-${invoice.extensionId}`, phase: "price-adjustment", number: invoice.number,
        label: "Extension invoice", issuedAt: invoice.issuedAt, amount: invoice.totalDuePence / 100,
        extensionId: invoice.extensionId, extensionTitles: invoice.lines.map(line => line.title).join(" ") });
    }
    for (const receipt of deliveriesByBooking.get(rental._id) ?? []) {
      rows.push({ rental, key: `delivery-${receipt.receiptId}`, phase: "delivery-receipt",
        number: receipt.number, label: deliveryReceiptTitles[receipt.deliveryLegs], issuedAt: receipt.issuedAt,
        amount: receipt.amountPence / 100, deliveryReceipt: receipt });
    }
    return rows;
  });
  const visible = documents.filter(d => (dateRange === "all" || (d.issuedAt ?? 0) >= Date.now() - Number(dateRange) * 86400000) &&
    matchesDocumentFilter(d, filter) && `${d.number} ${d.label} ${d.additionTitle ?? ""} ${d.extensionTitles ?? ""} ${d.deliveryReceipt?.originalInvoiceNumber ?? ""} ${d.rental._id} ${d.rental.guestName ?? ""} ${d.rental.guestEmail ?? ""} ${d.rental.lineItems.map(i => i.title).join(" ")}`.toLowerCase().includes(search.trim().toLowerCase()));
  const selection = visible.find(d => d.key === selected);
  const { data: detail, failed: detailFailed } = useOptionalConvexQuery(api.bookings.invoiceData, !retryingDetail && selection?.phase === "receipt" ? { token, bookingId: selection.rental._id as any } : "skip");
  const { data: returnRecord, failed: returnRecordFailed } = useOptionalConvexQuery(api.bookings.returnStatementData, !retryingDetail && selection?.phase === "return" ? { token, bookingId: selection.rental._id as any } : "skip");
  const { data: adjustment, failed: adjustmentFailed } = useOptionalConvexQuery(adjustmentInvoiceQuery, !retryingDetail && selection?.adjustmentId ? { token, bookingId: selection.rental._id, adjustmentId: selection.adjustmentId } : "skip");
  const { data: additionInvoice, failed: additionInvoiceFailed } = useOptionalConvexQuery(additionInvoiceQuery, !retryingDetail && selection?.additionId ? { token, bookingId: selection.rental._id, additionId: selection.additionId } : "skip");
  const { data: extensionInvoice, failed: extensionInvoiceFailed } = useOptionalConvexQuery(extensionInvoiceQuery, !retryingDetail && selection?.extensionId ? { token, bookingId: selection.rental._id, extensionId: selection.extensionId } : "skip");
  const detailReadFailed = detailFailed || returnRecordFailed || adjustmentFailed || additionInvoiceFailed || extensionInvoiceFailed;
  const selectedDetails = selection?.phase === "return" ? returnRecord : selection?.extensionId ? extensionInvoice : selection?.additionId ? additionInvoice
    : selection?.adjustmentId ? adjustment : detail;
  const detailTimedOut = useChatReadTimeout(selection && !selection.deliveryReceipt && !detailReadFailed && selectedDetails === undefined
    ? JSON.stringify([scope.current.epoch, selection.key, detailReadAttempt])
    : null);
  useEffect(() => {
    if (!selected || (!compact && !window.matchMedia("(max-width:1200px)").matches)) return;
    // Reactive detail updates must not pull the reader back after scrolling.
    const frame = requestAnimationFrame(() => detailPanel.current?.scrollIntoView({block:"start",behavior:"instant"}));
    return () => cancelAnimationFrame(frame);
  }, [selected, compact]);
  useEffect(()=>{
    if(selected !== null || focusAfterClose.current === null) return;
    const epoch=focusAfterClose.current;focusAfterClose.current=null;
    if(epoch===scope.current.epoch && selectedButton.current?.isConnected){
      selectedButton.current.focus({preventScroll:true});
      selectedButton.current.scrollIntoView({block:"center",behavior:"instant"});
    }
  },[selected,token]);
  function pdfRetry(document: DocumentRow) {
    if (!pdfFailure || failedDocumentKey !== document.key) return null;
    return <div data-testid="invoice-pdf-error" className={styles.pdfFailure}>
      <p role="alert">{pdfFailure.signIn ? "Couldn’t open this PDF. Sign in again if your session has expired." : "Couldn’t open this PDF. Please try again."}</p>
      <button type="button" className={styles.pdfRetry} data-testid="invoice-pdf-retry" disabled={!!busy} onClick={() => void open(document)}>Retry PDF</button>
    </div>;
  }
  function closeDetails(){close();focusAfterClose.current=scope.current.epoch;setChosen(null);}
  function close() { request.current++;controller.current?.abort();controller.current=null;setBusy(null);setPdfFailure(null);dialog.current?.close(); setPreview(null); if (activeUrl.current) URL.revokeObjectURL(activeUrl.current); activeUrl.current = null; }
  function resetDocumentSelection() {
    close();
    setChosen(null);
  }
  async function open(document: DocumentRow) {
    controller.current?.abort();const abort=new AbortController();controller.current=abort;
    const epoch=scope.current.epoch,attempt = ++request.current, { rental, phase, key } = document;
    setBusy(key); setPdfFailure(null);
    let signIn = false;
    try {
      const query = new URLSearchParams();
      if (phase !== "receipt") query.set("phase", document.extensionId ? "extension" : document.additionId ? "addition" : phase);
      if (document.adjustmentId) query.set("adjustmentId", document.adjustmentId);
      if (document.additionId) query.set("additionId", document.additionId);
      if (document.extensionId) query.set("extensionId", document.extensionId);
      if (document.deliveryReceipt) query.set("receiptId", document.deliveryReceipt.receiptId);
      const blob = await fetchRentalDocument(
        `/api/invoice/${encodeURIComponent(rental._id)}${query.size ? `?${query}` : ""}`, token, abort, "pdf",
        response => { signIn = response.status === 401 || response.status === 403; },
      );
      if (request.current !== attempt) return;
      if (activeUrl.current) URL.revokeObjectURL(activeUrl.current);
      const url = URL.createObjectURL(blob); activeUrl.current = url;
      setPreview({ url, epoch,name: `${document.number}.pdf` });
    } catch { if (request.current === attempt) setPdfFailure({ key, epoch, signIn }); }
    finally { if (request.current === attempt) { controller.current = null; setBusy(null); } }
  }
  const heading = compact ? "Rental receipts" : admin ? "Invoices" : "Rental documents";
  return <section className={styles.library} data-testid="invoice-library" data-layout={compact ? "customer-page" : undefined} data-compact={compact || undefined} data-admin={admin} data-has-detail={!!selection} aria-label="Rental invoice library">
    <div className={styles.invoiceWorkspace} data-testid="invoice-workspace">
    <div className={styles.directoryPanel} data-testid="invoice-directory"><div className={styles.toolbar} data-testid="invoice-toolbar"><div><h2>{heading}</h2><p>{compact ? "Read-only · paid rentals and settlements." : "View rental receipts, payments and issued settlements."}</p></div><div className={styles.searchControls}><label><span className="sr-only">Invoice issue date</span><select aria-label="Invoice issue date" value={dateRange} onChange={e=>{resetDocumentSelection();setDateRange(e.target.value);}}><option value="all">All dates</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option></select></label><label><span className="sr-only">Search rental documents</span><input value={search} onChange={e => {resetDocumentSelection();setSearch(e.target.value);}} placeholder={compact ? "Search receipts…" : admin ? "Search invoices, renters or items…" : "Search invoices or items…"} /></label></div></div>
    <div className={styles.tabs}>{[["all", "All loaded documents"], ["receipt", "Rental receipts"], ["return", "Return settlements"], ["price-adjustment", "Supplementary invoices"]].map(([key, label]) => <button key={key} aria-pressed={filter === key} aria-label={label} onClick={() => {if (filter !== key) {resetDocumentSelection();setFilter(key);}}}>{admin ? key === "all" ? "All" : key === "receipt" ? "Receipts" : key === "return" ? "Settlements" : "Supplements" : label}<span>{documents.filter(d => matchesDocumentFilter(d, key)).length}</span></button>)}</div>
    {retryableSummaryKeys.length > 0 && <div className={styles.pendingNotice} role="status" data-testid="invoice-summaries-error">
      <span>Some supplementary documents couldn’t load.</span>
      <button type="button" onClick={() => setSummaryRetries(current => {
        const retries = { ...current };
        for (const key of retryableSummaryKeys) retries[key] = (current[key] ?? 0) + 1;
        return retries;
      })}>Retry supplementary documents</button>
    </div>}
    {admin && pendingConfirmationRentals > 0 && <div className={styles.pendingNotice} role="status" data-testid="invoice-confirmation-pending"><strong>Waiting for booking confirmation</strong><span>{pendingConfirmationRentals} rental{pendingConfirmationRentals === 1 ? " is" : "s are"} awaiting confirmation. The receipt appears after payment and verification are complete.</span></div>}
    <div className={styles.workspace}>
    {rentals === undefined ? <p className={styles.empty}>Loading rental documents…</p> : !visible.length ? <p className={styles.empty}>{search ? "No documents match your search." : "No documents in this view yet. Paid rentals appear here automatically."}</p> : <div className={styles.list}><table data-admin={admin}><colgroup>{(admin?[19,18,20,12,11,14,6]:[24,25,16,13,16,6]).map((width,i)=><col key={i} style={{width:`${width}%`}}/>)}</colgroup><thead><tr><th>Document</th><th>Rental</th>{admin&&<th>Customer</th>}<th>Issued</th><th>Amount</th><th>Rental status</th><th><span className="sr-only">PDF</span></th></tr></thead><tbody>{visible.map(document=>{const {rental:r,key,number,label,issuedAt,amount}=document;return <tr key={key} data-testid="invoice-document-row" data-document-phase={document.phase} data-selected={selected===key}><td><button className={styles.document} aria-pressed={selected===key} onClick={e=>{selectedButton.current=e.currentTarget;close();setChosen({key,epoch:scope.current.epoch});}}><h3>{number}</h3><p>{label}</p></button>{selected !== key && pdfRetry(document)}</td><td data-label="Rental"><strong title={rentalPeriod(r.lineItems)}>{rentalPeriod(r.lineItems)}</strong><small title={r.lineItems.map(l=>l.title).join(", ")}>{r.lineItems[0]?.title??"Rental"}{r.lineItems.length>1?` +${r.lineItems.length-1}`:""}</small></td>{admin&&<td data-label="Customer"><strong title={r.guestName}>{r.guestName??"Rental customer"}</strong><small title={r.guestEmail}>{r.guestEmail??"Email not recorded"}</small></td>}<td data-label="Issued">{issuedAt==null?"Not recorded":compactDate(issuedAt)}</td><td className={styles.amount} data-label="Amount">{amount==null?"Settlement":formatGbp(amount)}</td><td data-label="Rental status"><span className={styles.status} data-status={r.status}>{r.status.replaceAll("_"," ")}</span></td><td>{selected===key || failedDocumentKey===key ? null : <button className={styles.pdfButton} disabled={!!busy} onClick={()=>void open(document)} title={`View ${label} PDF`} aria-label={`View PDF ${r._id} ${label}`}>{busy===key?"…":"↗"}</button>}</td></tr>})}</tbody></table></div>}

    </div>
    <footer className={styles.footer}><span>{visible.length} matching documents in {rentals?.length??0} loaded rentals</span>{onLoadMore&&(hasMore||loadingMore)&&<button disabled={loadingMore} onClick={onLoadMore}>{loadingMore?"Loading older records…":"Load older records"}</button>}</footer>
    </div>
    {selection && <aside ref={detailPanel} className={styles.detail} data-testid="invoice-detail" aria-label="Selected rental document"><header><div><small>{selection.label}</small><h3>{selection.extensionId ? extensionInvoice?.number ?? selection.number : selection.additionId ? additionInvoice?.number ?? selection.number : selection.phase === "return" ? returnRecord?.returnStatement?.number ?? selection.number : detail?.number ?? selection.number}</h3><p className={styles.reference}>Rental {selection.rental._id.slice(-8).toUpperCase()} · {rentalPeriod(selection.rental.lineItems)}</p></div><div className={styles.detailActions}>{failedDocumentKey !== selection.key && <button className={styles.openPdf} disabled={!!busy} onClick={()=>void open(selection)}>{busy ? "Opening…" : "Open PDF"}</button>}<button aria-label="Close document details" onClick={closeDetails}>×</button></div></header>{pdfRetry(selection)}{detailReadFailed || detailTimedOut ? <div data-testid="invoice-detail-read-error" role="status" className={styles.empty}>
        <p>Couldn’t load the selected document details.</p>
        <button type="button" onClick={() => { setDetailReadAttempt(attempt => attempt + 1); setRetryingDetail(true); }}>Retry document details</button>
      </div> : selection.deliveryReceipt ? <section className={styles.deliveryReceiptDetails} data-testid="delivery-receipt-detail"><h4>Delivery payment</h4><dl>
        <div><dt>Total</dt><dd>{formatGbp(selection.deliveryReceipt.amountPence / 100)}</dd></div>
        <div><dt>Paid by card</dt><dd>{formatGbp(selection.deliveryReceipt.cardPaidPence / 100)}</dd></div>
        <div><dt>Account credit applied</dt><dd>{formatGbp(selection.deliveryReceipt.creditAppliedPence / 100)}</dd></div>
        {selection.deliveryReceipt.originalInvoiceNumber && <div><dt>Original invoice</dt><dd>{selection.deliveryReceipt.originalInvoiceNumber}</dd></div>}
        <div><dt>Issued</dt><dd>{compactDate(selection.deliveryReceipt.issuedAt)}</dd></div>
      </dl></section> : selection.extensionId ? extensionInvoice === undefined ? <p>Loading extension invoice…</p> : !extensionInvoice ? <p role="alert">This invoice is unavailable. Please sign in again.</p> : <section data-testid="extension-invoice-detail"><h4>Rental extension</h4><div className={styles.equipmentHead}><span>Item or charge</span><span>Total</span></div>{extensionInvoice.lines.map((line,index)=><div className={styles.line} key={`${line.title}-${index}`}><div><strong>{line.title}</strong><small>{line.qty} × · {fmtDateYear(line.start)} – {fmtDateYear(line.end)}</small></div><span>{formatGbp(line.amountPence / 100)}</span></div>)}<dl>
      <div><dt>Total due</dt><dd>{formatGbp(extensionInvoice.totalDuePence / 100)}</dd></div>
      <div><dt>Paid by card</dt><dd>{formatGbp(extensionInvoice.cardPaidPence / 100)}</dd></div>
      <div><dt>Account credit applied · not cash</dt><dd>{formatGbp(extensionInvoice.accountCreditAppliedPence / 100)}</dd></div>
      {extensionInvoice.securityAuthorizationPence > 0 && <div><dt>Separate security amount · not in this invoice</dt><dd>{formatGbp(extensionInvoice.securityAuthorizationPence / 100)} · {extensionInvoice.securityAuthorizationStatus}</dd></div>}
      <div><dt>Original invoice</dt><dd>{extensionInvoice.originalInvoiceNumber}</dd></div><div><dt>Issued</dt><dd>{fmtDateYear(extensionInvoice.issuedAt)}</dd></div>
    </dl><p>Account credit is not a new cash payment. The security amount is separate from this invoice total.</p></section> : selection.additionId ? additionInvoice === undefined ? <p>Loading supplementary invoice…</p> : !additionInvoice ? <p role="alert">This invoice is unavailable. Please sign in again.</p> : <section data-testid="addition-invoice-detail"><h4>Additional rental</h4><p><strong>{additionInvoice.title}</strong><br />{additionInvoice.qty} × · {fmtDateYear(additionInvoice.start)} – {fmtDateYear(additionInvoice.end)}</p><dl>
      <div><dt>Rental charge</dt><dd>{formatGbp(additionInvoice.rentalAmountPence / 100)}</dd></div>
      {additionInvoice.discountPence > 0 && <div><dt>Discount</dt><dd>−{formatGbp(additionInvoice.discountPence / 100)}</dd></div>}
      {additionInvoice.securityChargePence > 0 && <div><dt>Security amount</dt><dd>{formatGbp(additionInvoice.securityChargePence / 100)}</dd></div>}
      {additionInvoice.membershipFeePence > 0 && <div><dt>Membership fee</dt><dd>{formatGbp(additionInvoice.membershipFeePence / 100)}</dd></div>}
      <div><dt>Total due</dt><dd>{formatGbp(additionInvoice.totalDuePence / 100)}</dd></div>
      <div><dt>Paid by card</dt><dd>{formatGbp(additionInvoice.cardPaidPence / 100)}</dd></div>
      <div><dt>Account credit applied · not cash</dt><dd>{formatGbp(additionInvoice.accountCreditAppliedPence / 100)}</dd></div>
      {additionInvoice.securityAuthorizationPence > 0 && <div><dt>Card authorisation · not charged</dt><dd>{formatGbp(additionInvoice.securityAuthorizationPence / 100)} · {additionInvoice.securityAuthorizationStatus}</dd></div>}
      <div><dt>Original invoice</dt><dd>{additionInvoice.originalInvoiceNumber}</dd></div><div><dt>Issued</dt><dd>{fmtDateYear(additionInvoice.issuedAt)}</dd></div>
    </dl><p>Account credit is not a new cash payment. A card authorisation is separate from the invoice and is not money collected.</p></section> : selection.adjustmentId ? adjustment === undefined ? <p>Loading supplementary invoice…</p> : !adjustment ? <p role="alert">This invoice is unavailable. Please sign in again.</p> : <section><h4>Additional rental payment</h4><dl>
      <div><dt>Original invoice</dt><dd>{adjustment.originalInvoiceNumber}</dd></div>
      <div><dt>Issued</dt><dd>{fmtDateYear(adjustment.issuedAt)}</dd></div>
      <div><dt>Paid by card</dt><dd>{formatGbp(adjustment.amountPence / 100)}</dd></div>
    </dl>{adjustment.description && <p>{adjustment.description}</p>}</section> : selection.phase === "return" ? returnRecord === undefined ? <p>Loading return statement…</p> : !returnRecord?.returnStatement ? <p role="alert">This return statement is unavailable.</p> : <section data-testid="return-statement-detail"><h4>Issued return settlement</h4><dl>
      <div><dt>Security payment refunded</dt><dd>{formatGbp(returnRecord.returnStatement.securityRefunded)}</dd></div>
      <div><dt>Documented damage or loss</dt><dd>{formatGbp(returnRecord.returnStatement.damageTotal)}</dd></div>
      <div><dt>Damage collected from card hold</dt><dd>{formatGbp(returnRecord.returnStatement.damageFromHold)}</dd></div>
      <div><dt>Late rental assessed</dt><dd>{formatGbp(returnRecord.returnStatement.lateAssessed)}</dd></div>
    </dl>{returnRecord.returnStatement.damageNote && <p>{returnRecord.returnStatement.damageNote}</p>}</section> : detail === undefined ? <p>Loading authorised rental record…</p> : !detail ? <p role="alert">This record is unavailable. Please sign in again.</p> : <><section className={styles.customerMeta}><div><h4>Customer</h4><p className={styles.customerName}>{detail.customerName ?? "Rental customer"}</p>{detail.email && <p data-testid="invoice-customer-email">{detail.email}</p>}{detail.customerPhone && (phoneDialTarget(detail.customerPhone) ? <a data-testid="invoice-customer-phone" className={styles.customerContact} href={`tel:${phoneDialTarget(detail.customerPhone)}`}>{detail.customerPhone}</a> : <p>{detail.customerPhone}</p>)}{detail.billingAddress && <p data-testid="invoice-customer-address" className={styles.customerAddress}>{detail.billingAddress}</p>}</div><div><h4>Invoice details</h4><p>Issued {fmtDateYear(detail.issuedAt)}</p><p>Rental status <span className={styles.status} data-status={detail.status}>{detail.status.replaceAll("_", " ")}</span></p></div></section><section><h4>Rented equipment</h4><div className={styles.equipmentHead}><span>Item</span><span>Total</span></div>{detail.lineItems.map((line:InvoiceLine, index:number) => <div className={styles.line} key={index}>{!!detail.equipmentImages?.[index]?.length && <SmartImage fit="contain" src={detail.equipmentImages[index][0]} fallbackSources={detail.equipmentImages[index]} alt={line.title} className={styles.equipmentImage}/>}<div><strong>{line.title}</strong><small>{line.qty} × · {fmtDateYear(line.start)} – {fmtDateYear(line.end)}</small></div><span>{formatGbp(line.lineTotal)}</span></div>)}</section><section><h4>Rental payment record</h4><dl><div><dt>Rental subtotal</dt><dd>{formatGbp(detail.subtotal)}</dd></div>{detail.discount > 0 && <div><dt>Discount</dt><dd>−{formatGbp(detail.discount)}</dd></div>}{detail.creditApplied > 0 && <div><dt>Total credit applied</dt><dd>−{formatGbp(detail.creditApplied)}</dd></div>}{detail.membershipCreditApplied > 0 && <div><dt>Subscription portion · included above</dt><dd>{formatGbp(detail.membershipCreditApplied)}</dd></div>}{detail.deliveryFee > 0 && <div><dt>Delivery</dt><dd>{formatGbp(detail.deliveryFee)}</dd></div>}<div><dt>Receipt amount</dt><dd>{formatGbp(detail.total)}</dd></div><div><dt>Confirmed rental refunds</dt><dd>{formatGbp(detail.rentalRefunded)}</dd></div>{detail.accountCreditIssued > 0 && <div><dt>Account credit issued · no card refund</dt><dd>{formatGbp(detail.accountCreditIssued)}</dd></div>}</dl></section><section><h4>Refundable security</h4><dl><div><dt>Deposit payment</dt><dd>{formatGbp(detail.depositAmount)}</dd></div><div><dt>Deposit refunded</dt><dd>{detail.depositRefundAmount === null ? "Not recorded" : formatGbp(detail.depositRefundAmount)}</dd></div><div><dt>Original card authorisation</dt><dd>{formatGbp(detail.depositHoldAmount)}</dd></div></dl><p>Authorisation status: {detail.depositHoldStatus?.replaceAll("_", " ") ?? "Not recorded"}. A released authorisation is separate from a cash refund.</p></section></>}</aside>}

    </div>
    <dialog ref={dialog} onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }} className={styles.preview}>{activePreview && <><header><strong>{activePreview.name}</strong><div><a href={activePreview.url} download={activePreview.name}>Download PDF</a><button onClick={close}>Close</button></div></header><iframe src={activePreview.url} title={activePreview.name} /></>}</dialog>
  </section>;
}
