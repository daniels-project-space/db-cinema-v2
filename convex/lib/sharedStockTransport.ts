import { paidPendingStockFingerprint } from "./paidPendingStockItems";

type Item = { itemId: string; start: number; returnAt: number; quantity: number };
type AmendmentClaim = { requestId: string; fingerprint: string };
type AmendmentTerminalEvidence =
  | { kind: "zero_card_aborted" }
  | { kind: "replacement_aborted"; previousSessionId: string }
  | { kind: "expired_unpaid"; sessionId: string; sessionStatus: "expired"; paymentStatus: "unpaid" }
  | { kind: "refunded"; sessionId: string; paymentIntentId: string; refundId: string; refundStatus: "succeeded"; amountPence: number; currency: "GBP" };
type RecoveryArgs = { bookingId: string; bookingRevision: number; warningRevision: number; warningFingerprint: string; evidenceFingerprint: string; basisFingerprint?: string; managerEpoch: number; items: Item[] };
export type StockRequest =
  | { operation: "checkRecoveryFenceSet"; args: { epoch: number; fences: Array<{ bookingId: string; revision: number; fingerprint: string }> } }
  | { operation: "stageRecoveryFirstImport"; args: RecoveryArgs }
  | { operation: "reserveRecoveryFirstImport"; args: RecoveryArgs }
  | { operation: "ackRecoveryReservation"; args: RecoveryArgs & { siteGeneration: number } }
  | { operation: "prepareRecoveryRelease"; args: RecoveryArgs & { siteGeneration: number; receiptVersion?: 2; priorBookingRevision?: number; priorEvidenceFingerprint?: string } }
  | { operation: "acquire"; args: { requestId: string; bookingId?: string; items: Item[] } }
  | { operation: "acquireZero"; args: { requestId:string; bookingId:string; oldItems:Item[]; newItems:Item[] } }
  | { operation: "reserveBooking"; args: { requestId:string; bookingId:string; bookingRevision:number; items:Item[] } }
  | { operation: "bindBookingReservation"; args: { requestId:string; fingerprint:string; sessionId:string } }
  | { operation: "releaseBookingReservation"; args: { requestId:string; fingerprint:string; sessionId:string; sessionStatus:"expired"; paymentStatus:"unpaid" } }
  | { operation: "reserveExtension"; args: { requestId: string; bookingId: string; sourceRevision: number; fundingSnapshot: string; cardDuePence: number; creditAppliedPence: number; oldItems: Item[]; newItems: Item[] } }
  | { operation: "bindExtensionPayment"; args: AmendmentClaim & { sessionId: string } }
  | { operation: "releaseExtension"; args: AmendmentClaim & { evidence: AmendmentTerminalEvidence } }
  | { operation: "reserveAddition"; args: { requestId: string; bookingId: string; sourceRevision: number; fundingSnapshot: string; cardDuePence: number; creditAppliedPence: number; oldItems: Item[]; newItems: Item[];
      replaces?: AmendmentClaim & { sessionId: string; sessionStatus: "expired"; paymentStatus: "unpaid" } } }
  | { operation: "bindAdditionPayment"; args: AmendmentClaim & { sessionId: string } }
  | { operation: "releaseAddition"; args: AmendmentClaim & { evidence: AmendmentTerminalEvidence } }
  | { operation: "acquireActiveSplit"; args: { requestId:string; bookingId:string; bookingRevision:number; exchangeAt:number; oldItems:Item[]; newItems:Item[]; attestationIds:string[] } }
  | { operation: "findActiveSplitEvidence"; args: { bookingId:string; bookingRevision:number; exchangeAt:number; oldItems:Item[]; newItems:Item[] } }
  | { operation: "readActiveSplitHandover"; args: { requestId:string; fingerprint:string } }
  | { operation: "checkActiveSplit"; args: { requestId:string; fingerprint:string } }
  | { operation: "convertActiveSplit"; args: { requestId:string; fingerprint:string; bookingRevision:number } }
  | { operation: "fenceActiveSplitCompensation"; args: { requestId:string; fingerprint:string; paymentAttemptId:string } }
  | { operation: "acquirePaidBooking"; args: { requestId:string; bookingId:string; bookingRevision:number; checkoutSessionId?:string; verificationState:"pending"; paymentEvidence:{status:"succeeded";paymentIntentId:string;paidAt:number}|{status:"no_payment_required";checkoutSessionId:string;paidAt:number}; items:Item[] } }
  | { operation: "releaseBooking"; args: { bookingId:string; bookingRevision:number; eventId:string; receiptVersion?:2; reason:"booking_cancelled"|"booking_returned" } }
  | { operation: "inspectNoHandoverAllocation"; args: { bookingId: string; bookingRevision: number; items: Item[] } }
  | { operation: "releaseNoHandoverAllocation"; args: { bookingId: string; bookingRevision: number; closureId: string; mirrorId: string; items: Item[] } }
  | { operation: "beginExecution"; args: { id: string; fingerprint: string; executionKey: string } }
  | { operation: "checkExecution"; args: { id: string; fingerprint: string; executionKey: string } }
  | { operation: "checkConversion"; args: { id: string; fingerprint: string; executionKey: string; receipt: Record<string, unknown> } }
  | { operation: "releaseCompensated"; args: { id: string; fingerprint: string; executionKey: string; evidence: { swapId:string; bookingId:string; bookingRevision:number; paymentIntentId:string; refundId:string; refundStatus:"succeeded"; amountPence:number; refundAttemptedAt:number; windows:Array<{itemId:string;start:number;end:number;quantity:number}> } } }
  | { operation: "checkCompensatedRelease"; args: { id: string; fingerprint: string; executionKey: string; evidence: { swapId:string; bookingId:string; bookingRevision:number; paymentIntentId:string; refundId:string; refundStatus:"succeeded"; amountPence:number; refundAttemptedAt:number; windows:Array<{itemId:string;start:number;end:number;quantity:number}> } } }
  | { operation: "releasePrepared"; args: { id: string; fingerprint: string; reason: "withdrawn_before_execution" | "renter_declined_before_execution" | "abandoned_before_execution" } };

export type StockTransportResult = { status: "offline" | "unknown" | "capacity_conflict" } | { status: "confirmed"; result: Record<string, unknown> };
const MAX_RESPONSE = 16384;

function validRecoveryItems(items: Item[]): boolean {
  return Array.isArray(items) && items.length > 0 && items.length <= 512 && items.every(line =>
    line && typeof line.itemId === "string" && !!line.itemId.trim() && Number.isSafeInteger(line.start) && line.start >= 0 &&
    Number.isSafeInteger(line.returnAt) && line.returnAt > line.start && Number.isSafeInteger(line.returnAt + 3600000) &&
    Number.isSafeInteger(line.quantity) && line.quantity > 0);
}

function validRecoveryArgs(args: RecoveryArgs): boolean {
  return typeof args.bookingId === "string" && !!args.bookingId.trim() && args.bookingId.length <= 255 &&
    Number.isSafeInteger(args.bookingRevision) && Number.isSafeInteger(args.warningRevision) && args.warningRevision >= 0 && args.bookingRevision >= args.warningRevision &&
    Number.isSafeInteger(args.managerEpoch) && args.managerEpoch >= 1 && /^[a-f0-9]{64}$/.test(args.warningFingerprint) && /^[a-f0-9]{64}$/.test(args.evidenceFingerprint) &&
    (args.basisFingerprint === undefined || /^[a-f0-9]{64}$/.test(args.basisFingerprint)) && validRecoveryItems(args.items);
}

function validReleaseIdentity(args: Extract<StockRequest, { operation: "prepareRecoveryRelease" }>['args']): boolean {
  if (args.receiptVersion === undefined) return args.priorBookingRevision === undefined && args.priorEvidenceFingerprint === undefined;
  return args.receiptVersion === 2 && typeof args.basisFingerprint === "string" && /^[a-f0-9]{64}$/.test(args.basisFingerprint) &&
    Number.isSafeInteger(args.priorBookingRevision) && args.priorBookingRevision! >= 0 && args.priorBookingRevision! < args.bookingRevision &&
    typeof args.priorEvidenceFingerprint === "string" && /^[a-f0-9]{64}$/.test(args.priorEvidenceFingerprint);
}

function validRecoveryFenceSet(args: Extract<StockRequest, { operation: "checkRecoveryFenceSet" }>["args"]): boolean {
  const { epoch, fences } = args;
  return Number.isSafeInteger(epoch) && epoch > 0 && Array.isArray(fences) && fences.length > 0 && fences.length <= 500 &&
    new Set(fences.map(fence => fence?.bookingId)).size === fences.length && fences.every(fence =>
      fence && typeof fence.bookingId === "string" && !!fence.bookingId.trim() && fence.bookingId.length <= 255 &&
      Number.isSafeInteger(fence.revision) && fence.revision >= 0 && /^[a-f0-9]{64}$/.test(fence.fingerprint));
}

function endpoint(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== "https:" || !/^[a-z0-9-]+\.convex\.site$/.test(url.hostname) || url.port || url.username || url.password || url.pathname !== "/dbcinema/booking-sync" || url.search || url.hash) throw Error("Invalid Rental Manager endpoint.");
  return `${url.origin}/dbcinema/shared-stock`;
}

export function sharedStockTransportConfigured(managerUrl?: string, secret?: string): boolean {
  if (!managerUrl || !secret || secret.length < 32) return false;
  try { endpoint(managerUrl); return true; } catch { return false; }
}

async function boundedText(response: Response): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_RESPONSE)) throw Error("Invalid stock response.");
  if (!response.body) throw Error("Missing stock response.");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_RESPONSE) { await reader.cancel(); throw Error("Invalid stock response."); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function validReceipt(request: StockRequest, receipt: any): boolean {
  if (request.operation === "reserveBooking" || request.operation === "bindBookingReservation" || request.operation === "releaseBookingReservation") {
    const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
    const result = receipt?.result;
    if (receipt?.version !== 1 || receipt.operation !== request.operation || Object.keys(receipt).sort().join(",") !== "operation,request,result,version" ||
        JSON.stringify(canonical(receipt.request)) !== JSON.stringify(canonical({source:"website", ...request.args})) ||
        result?.requestId !== request.args.requestId || typeof result.replayed !== "boolean") return false;
    if (request.operation === "reserveBooking") return result.fingerprint === paidPendingStockFingerprint(request.args.items) && result.holdsStock === true;
    if (result.fingerprint !== request.args.fingerprint || result.sessionId !== request.args.sessionId) return false;
    return request.operation !== "releaseBookingReservation" || result.released === true;
  }
  if (request.operation === "reserveExtension" || request.operation === "bindExtensionPayment" || request.operation === "releaseExtension" ||
      request.operation === "reserveAddition" || request.operation === "bindAdditionPayment" || request.operation === "releaseAddition") {
    const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) :
      value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
    const result = receipt?.result;
    const shapeMatches = receipt?.version === 1 && receipt.operation === request.operation &&
      Object.keys(receipt).sort().join(",") === "operation,request,result,version" &&
      JSON.stringify(canonical(receipt.request)) === JSON.stringify(canonical({ source: "website", ...request.args })) &&
      result?.requestId === request.args.requestId && typeof result.replayed === "boolean";
    if (!shapeMatches) return false;
    if (request.operation === "bindExtensionPayment" || request.operation === "bindAdditionPayment")
      return result.fingerprint === request.args.fingerprint && result.sessionId === request.args.sessionId;
    if (request.operation === "releaseExtension" || request.operation === "releaseAddition")
      return result.fingerprint === request.args.fingerprint && typeof result.bookingId === "string" && !!result.bookingId &&
        result.released === true && result.paymentVerified === false;
    const { bookingId, sourceRevision, fundingSnapshot } = request.args;
    return result.bookingId === bookingId && result.sourceRevision === sourceRevision &&
      result.fundingSnapshot === fundingSnapshot && typeof result.fingerprint === "string" && /^[a-f0-9]{64}$/.test(result.fingerprint) &&
      result.holdsStock === true;
  }
  if(request.operation==="convertActiveSplit"){
    const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    const result=receipt?.result;
    if(receipt?.version!==1||receipt.operation!==request.operation||Object.keys(receipt).sort().join(",")!=="operation,request,result,version"||JSON.stringify(canonical(receipt.request))!==JSON.stringify(canonical({source:"website",...request.args}))||typeof result?.receipt!=="string"||typeof result.replayed!=="boolean"||result.stockRisk!==false||result.paymentVerified!==false)return false;
    try{const evidence=JSON.parse(result.receipt);return evidence.kind==="active_split_conversion_v1"&&evidence.requestId===request.args.requestId&&evidence.fingerprint===request.args.fingerprint&&evidence.bookingRevision===request.args.bookingRevision&&typeof evidence.bookingId==="string"&&!!evidence.bookingId&&typeof evidence.handoverEvidence==="string"&&Array.isArray(evidence.windows)&&evidence.windows.length>0;}catch{return false;}
  }
  if(request.operation==="fenceActiveSplitCompensation"){
    const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    const result=receipt?.result;
    if(receipt?.version!==1||receipt.operation!==request.operation||Object.keys(receipt).sort().join(",")!=="operation,request,result,version"||JSON.stringify(canonical(receipt.request))!==JSON.stringify(canonical({source:"website",...request.args}))||result?.requestId!==request.args.requestId||result?.fingerprint!==request.args.fingerprint||result?.paymentAttemptId!==request.args.paymentAttemptId||typeof result.bookingId!=="string"||!result.bookingId||!Number.isSafeInteger(result.bookingRevision)||result.bookingRevision<1||typeof result.replayed!=="boolean"||result.stockReleased!==false||result.paymentVerified!==false||typeof result.receipt!=="string")return false;
    try{const evidence=JSON.parse(result.receipt),observation=JSON.parse(evidence.noHandoverEvidence);return evidence.kind==="active_split_compensation_fence_v1"&&evidence.requestId===request.args.requestId&&evidence.fingerprint===request.args.fingerprint&&evidence.paymentAttemptId===request.args.paymentAttemptId&&evidence.bookingId===result.bookingId&&evidence.bookingRevision===result.bookingRevision&&observation.kind==="active_split_no_handover_v1"&&observation.claimRequestId===request.args.requestId&&observation.fingerprint===request.args.fingerprint&&observation.bookingId===result.bookingId&&observation.bookingRevision===result.bookingRevision&&typeof observation.actorIssuer==="string"&&!!observation.actorIssuer&&typeof observation.actorSubject==="string"&&!!observation.actorSubject&&typeof observation.eventId==="string"&&!!observation.eventId&&Number.isSafeInteger(observation.observedAt);}catch{return false;}
  }
  if(request.operation==="checkActiveSplit"){
    const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    return receipt?.version===1&&receipt.operation===request.operation&&Object.keys(receipt).sort().join(",")==="operation,request,result,version"&&JSON.stringify(canonical(receipt.request))===JSON.stringify(canonical({source:"website",...request.args}))&&receipt.result?.requestId===request.args.requestId&&receipt.result?.fingerprint===request.args.fingerprint&&typeof receipt.result?.bookingId==="string"&&!!receipt.result.bookingId&&Number.isSafeInteger(receipt.result?.bookingRevision)&&receipt.result.bookingRevision>0&&Number.isSafeInteger(receipt.result?.checkedAt)&&receipt.result.checkedAt>0&&receipt.result.stockRisk===false&&receipt.result.paymentVerified===false;
  }
  if(request.operation==="readActiveSplitHandover"){
    const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    if(receipt?.version!==1||receipt.operation!==request.operation||Object.keys(receipt).sort().join(",")!=="operation,request,result,version"||JSON.stringify(canonical(receipt.request))!==JSON.stringify(canonical({source:"website",...request.args}))||receipt.result?.requestId!==request.args.requestId||receipt.result?.fingerprint!==request.args.fingerprint||typeof receipt.result?.receipt!=="string"||typeof receipt.result?.bookingId!=="string"||!Number.isSafeInteger(receipt.result?.bookingRevision)||receipt.result.bookingRevision<1||typeof receipt.result?.stockRisk!=="boolean")return false;
    try {const evidence=JSON.parse(receipt.result.receipt);return evidence?.version===1&&evidence.claimRequestId===request.args.requestId&&evidence.fingerprint===request.args.fingerprint&&typeof evidence.eventId==="string"&&!!evidence.eventId&&Number.isSafeInteger(evidence.occurredAt)&&Array.isArray(evidence.items)&&evidence.items.length>0;}catch{return false;}
  }
  if (request.operation === "findActiveSplitEvidence") {
    const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    const ids=receipt?.result?.attestationIds;
    return receipt?.version===1&&receipt.operation===request.operation&&Object.keys(receipt).sort().join(",")==="operation,request,result,version"&&
      JSON.stringify(canonical(receipt.request))===JSON.stringify(canonical({source:"website",...request.args}))&&receipt.result?.bookingId===request.args.bookingId&&receipt.result?.bookingRevision===request.args.bookingRevision&&
      Array.isArray(ids)&&ids.length>0&&ids.length<=256&&new Set(ids).size===ids.length&&ids.every((id:any)=>typeof id==="string"&&id.length>0&&id.length<=255)&&receipt.result?.replayed===false;
  }
  if (request.operation === "acquireActiveSplit") {
    const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    const fingerprint=JSON.stringify(canonical(request));
    return receipt?.version===1&&receipt.operation===request.operation&&Object.keys(receipt).sort().join(",")==="operation,request,result,version"&&
      JSON.stringify(canonical(receipt.request))===JSON.stringify(canonical({source:"website",...request.args}))&&receipt.result?.requestId===request.args.requestId&&receipt.result?.fingerprint===fingerprint&&
      (receipt.result?.state==="prepared"||receipt.result?.state==="execution_started")&&typeof receipt.result?.replayed==="boolean";
  }
  if (request.operation === "stageRecoveryFirstImport" || request.operation === "reserveRecoveryFirstImport" || request.operation === "ackRecoveryReservation" || request.operation === "prepareRecoveryRelease") {
    const args = request.args;
    if (!validRecoveryArgs(args)) return false;
    const rows = args.items.map(line => ({ ...line, end: line.returnAt + 3600000 }))
      .sort((left, right) => left.itemId.localeCompare(right.itemId) || left.start - right.start || left.end - right.end || left.quantity - right.quantity);
    const fingerprint = JSON.stringify(rows.map(line => [line.itemId, line.start, line.end, line.quantity]));
    if ((request.operation === "ackRecoveryReservation" || request.operation === "prepareRecoveryRelease") && (!Number.isSafeInteger(request.args.siteGeneration) || request.args.siteGeneration < 1)) return false;
    if (request.operation === "prepareRecoveryRelease") {
      if (!validReleaseIdentity(request.args)) return false;
      const successor = request.args.receiptVersion === 2;
      const keys = ["bookingId", "bookingRevision", "evidenceFingerprint", "managerEpoch", "ok", "operation", "releaseAuthorized", "replayed", "siteGeneration", "stockFingerprint", "version", "warningFingerprint", "warningRevision", ...(successor ? ["basisFingerprint", "priorBookingRevision", "priorEvidenceFingerprint"] : [])].sort().join(",");
      return !!receipt && Object.keys(receipt).sort().join(",") === keys && receipt.version === (successor ? 2 : 1) && receipt.ok === true &&
        receipt.operation === request.operation && receipt.bookingId === args.bookingId && receipt.bookingRevision === args.bookingRevision &&
        receipt.warningRevision === args.warningRevision && receipt.warningFingerprint === args.warningFingerprint && receipt.evidenceFingerprint === args.evidenceFingerprint &&
        receipt.managerEpoch === args.managerEpoch && receipt.siteGeneration === request.args.siteGeneration && receipt.stockFingerprint === fingerprint &&
        (!successor || (receipt.basisFingerprint === args.basisFingerprint && receipt.priorBookingRevision === request.args.priorBookingRevision && receipt.priorEvidenceFingerprint === request.args.priorEvidenceFingerprint)) &&
        typeof receipt.replayed === "boolean" && receipt.releaseAuthorized === false;
    }
    const keys = ["bookingId", "bookingRevision", "evidenceFingerprint", "managerEpoch", "ok", "operation", "recoveryAuthorized", "replayed", "reservesStock", "stockFingerprint", "version", "warningFingerprint", "warningRevision", ...(args.basisFingerprint === undefined ? [] : ["basisFingerprint"]), ...(request.operation === "ackRecoveryReservation" ? ["siteGeneration"] : [])].sort().join(",");
    return !!receipt && Object.keys(receipt).sort().join(",") === keys &&
      receipt.version === 1 && receipt.ok === true && receipt.operation === request.operation && receipt.bookingId === args.bookingId &&
      receipt.bookingRevision === args.bookingRevision && receipt.warningRevision === args.warningRevision && receipt.warningFingerprint === args.warningFingerprint &&
      receipt.evidenceFingerprint === args.evidenceFingerprint && receipt.managerEpoch === args.managerEpoch && receipt.stockFingerprint === fingerprint &&
      (args.basisFingerprint === undefined || receipt.basisFingerprint === args.basisFingerprint) &&
      (request.operation !== "ackRecoveryReservation" || receipt.siteGeneration === request.args.siteGeneration) &&
      typeof receipt.replayed === "boolean" &&
      (request.operation === "stageRecoveryFirstImport" ? receipt.reservesStock === false || (receipt.reservesStock === true && receipt.replayed === true) : receipt.reservesStock === true) &&
      receipt.recoveryAuthorized === false;
  }
  if (request.operation === "checkRecoveryFenceSet") {
    const { epoch, fences } = request.args;
    return validRecoveryFenceSet(request.args) &&
      receipt?.version === 1 && Object.keys(receipt).sort().join(",") === "allocationValidated,epoch,fenceCount,ok,operation,version" &&
      receipt.ok === true && receipt.operation === request.operation && receipt.epoch === epoch &&
      receipt.fenceCount === fences.length && receipt.allocationValidated === false;
  }
  if (request.operation === "acquirePaidBooking") {
    const outcome = receipt?.outcome;
    const expectedExecutionKey = `booking_execution_${request.args.bookingId}`;
    const fingerprint = paidPendingStockFingerprint(request.args.items);
    const keys = ["bookingId", "fingerprint", "holdsStock", "ok", "operation", "outcome", "replayed", "requestId", "version", ...(receipt?.executionKey === undefined ? [] : ["executionKey"])].sort().join(",");
    const executionStarted = outcome === "execution_started" && receipt.holdsStock === true && receipt.executionKey === expectedExecutionKey;
    const converted = outcome === "converted" && receipt.holdsStock === false && (receipt.executionKey === undefined || receipt.executionKey === expectedExecutionKey);
    return receipt?.version === 1 && receipt?.ok === true && Object.keys(receipt).sort().join(",") === keys &&
      receipt.operation === request.operation && receipt.bookingId === request.args.bookingId &&
      receipt.requestId === request.args.requestId && receipt.fingerprint === fingerprint &&
      (executionStarted || converted) && typeof receipt.replayed === "boolean";
  }
  if (request.operation === "inspectNoHandoverAllocation") {
    const { bookingId, bookingRevision, items } = request.args;
    return receipt?.version === 1 && receipt.ok === true &&
      Object.keys(receipt).sort().join(",") === "allocationFingerprint,bookingId,bookingRevision,claimHeld,mirrorId,ok,operation,version" &&
      receipt.operation === request.operation && receipt.bookingId === bookingId && receipt.bookingRevision === bookingRevision &&
      receipt.allocationFingerprint === paidPendingStockFingerprint(items) && receipt.claimHeld === true &&
      typeof receipt.mirrorId === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(receipt.mirrorId);
  }
  if (request.operation === "releaseNoHandoverAllocation") {
    const { bookingId, bookingRevision, closureId, mirrorId, items } = request.args;
    return receipt?.version === 1 && receipt.ok === true &&
      Object.keys(receipt).sort().join(",") === "allocationFingerprint,bookingId,bookingRevision,claimReleased,closureId,mirrorId,mirrorReleased,ok,operation,version" &&
      receipt.operation === request.operation && receipt.bookingId === bookingId && receipt.bookingRevision === bookingRevision &&
      receipt.closureId === closureId && receipt.mirrorId === mirrorId && receipt.claimReleased === true && receipt.mirrorReleased === true &&
      receipt.allocationFingerprint === paidPendingStockFingerprint(items);
  }
  if (request.operation === "releaseBooking") {
    const { bookingId, receiptVersion, bookingRevision, eventId, reason } = request.args;
    const exact = receiptVersion === 2;
    const keys = exact ? "bookingId,bookingRevision,eventId,idempotent,ok,operation,outcome,reason,releasedClaims,version"
      : "bookingId,idempotent,ok,operation,outcome,releasedClaims,version";
    return receipt?.version === (exact ? 2 : 1) && Object.keys(receipt).sort().join(",") === keys &&
      receipt.ok === true && receipt.operation === request.operation && receipt.bookingId === bookingId &&
      receipt.outcome === "released" && Number.isSafeInteger(receipt.releasedClaims) && receipt.releasedClaims >= 0 &&
      typeof receipt.idempotent === "boolean" &&
      (!exact || receipt.bookingRevision === bookingRevision && receipt.eventId === eventId && receipt.reason === reason);
  }
  if (!receipt || receipt.version !== 1 || receipt.operation !== request.operation || !receipt.request || receipt.request.source !== "website" || !receipt.result || typeof receipt.result !== "object" || typeof receipt.result.replayed !== "boolean") return false;
  const actual = receipt.request;
  if (request.operation === "acquire") {
    const expectedKeys = request.args.bookingId === undefined ? "items,requestId,source" : "bookingId,items,requestId,source";
    if (Object.keys(actual).sort().join(",") !== expectedKeys || actual.requestId !== request.args.requestId || actual.bookingId !== request.args.bookingId || !Array.isArray(actual.items) || actual.items.length !== request.args.items.length || !actual.items.every((line: any, index: number) => {
      const expected = request.args.items[index];
      return line && Object.keys(line).sort().join(",") === "itemId,quantity,returnAt,start" && line.itemId === expected.itemId && line.start === expected.start && line.returnAt === expected.returnAt && line.quantity === expected.quantity;
    })) return false;
  } else if(request.operation === "acquireZero") {
    const same=(actualItems:any,expected:Item[])=>Array.isArray(actualItems)&&actualItems.length===expected.length&&actualItems.every((line:any,index:number)=>line&&Object.keys(line).sort().join(",")==="itemId,quantity,returnAt,start"&&line.itemId===expected[index].itemId&&line.start===expected[index].start&&line.returnAt===expected[index].returnAt&&line.quantity===expected[index].quantity);
    if(Object.keys(actual).sort().join(",")!=="bookingId,newItems,oldItems,requestId,source"||actual.requestId!==request.args.requestId||actual.bookingId!==request.args.bookingId||!same(actual.oldItems,request.args.oldItems)||!same(actual.newItems,request.args.newItems))return false;
  } else {
    const expected = request.args;
    const keys = request.operation === "releasePrepared" ? ["fingerprint", "id", "reason", "source"] : request.operation === "checkConversion" ? ["executionKey", "fingerprint", "id", "receipt", "source"] : request.operation === "releaseCompensated" || request.operation === "checkCompensatedRelease" ? ["evidence", "executionKey", "fingerprint", "id", "source"] : ["executionKey", "fingerprint", "id", "source"];
    if (Object.keys(actual).sort().join(",") !== keys.join(",") || actual.id !== expected.id || actual.fingerprint !== expected.fingerprint || (request.operation === "releasePrepared" ? actual.reason !== request.args.reason : actual.executionKey !== request.args.executionKey)) return false;
    if(request.operation === "checkConversion") {
      const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
      if(JSON.stringify(canonical(actual.receipt))!==JSON.stringify(canonical(request.args.receipt)))return false;
    }
    if(request.operation === "releaseCompensated" || request.operation === "checkCompensatedRelease") {
      const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
      if(JSON.stringify(canonical(actual.evidence))!==JSON.stringify(canonical(request.args.evidence)))return false;
    }
  }
  const result = receipt.result;
  if(request.operation === "checkCompensatedRelease")return result.state === "compensated_released";
  if(request.operation === "checkConversion" && typeof result.stockRisk !== "boolean")return false;
  if(request.operation === "acquireZero") {
    const normalize=(items:Item[])=>items.map(line=>[line.itemId,line.start,line.returnAt,line.quantity]);
    const fingerprint=JSON.stringify(["zero-capacity-v1",request.args.bookingId,normalize(request.args.oldItems),normalize(request.args.newItems)]);
    const claimReady=result.state==="prepared"||result.state==="execution_started";
    const alreadyConverted=result.state==="converted"&&typeof result.stockRisk==="boolean";
    return typeof result.requestId==="string"&&result.requestId.length>0&&result.requestId.length<256&&result.requestId===request.args.requestId&&result.fingerprint===fingerprint&&(claimReady||alreadyConverted);
  }
  if (request.operation === "acquire") {
    const lines = request.args.items.map(line => ({ ...line, end: line.returnAt + 3600000 })).sort((left, right) => left.itemId.localeCompare(right.itemId) || left.start - right.start || left.end - right.end || left.quantity - right.quantity);
    const fingerprint = JSON.stringify(lines.map(line => [line.itemId, line.start, line.end, line.quantity]));
    const claimReady=result.state==="prepared"||result.state==="execution_started";
    const alreadyConverted=result.state==="converted"&&typeof result.stockRisk==="boolean";
    return typeof result.requestId === "string" && result.requestId.length > 0 && result.requestId.length < 256 && result.requestId === request.args.requestId && result.fingerprint === fingerprint && (claimReady||alreadyConverted);
  }
  return result.state === (request.operation === "releasePrepared" ? "released" : request.operation === "releaseCompensated" ? "compensated_released" : request.operation === "checkConversion" ? "converted" : "execution_started");
}

export async function sendSharedStockRequest(request: StockRequest, config: { enabled: boolean; managerUrl?: string; secret?: string; fetcher?: typeof fetch; timeoutMs?: number }): Promise<StockTransportResult> {
  if (request.operation === "reserveExtension" || request.operation === "reserveAddition") {
    const { requestId, bookingId, sourceRevision, fundingSnapshot, cardDuePence, creditAppliedPence, oldItems, newItems } = request.args;
    const pattern = request.operation === "reserveAddition" ? /^addition_[\w.-]{16,}$/ : /^extension_[\w.-]{16,}$/;
    if (typeof requestId !== "string" || requestId.length > 255 || !pattern.test(requestId) ||
        typeof bookingId !== "string" || bookingId.length > 255 || !/^[\w:.-]+$/.test(bookingId) ||
        !Number.isSafeInteger(sourceRevision) || sourceRevision < 1 || typeof fundingSnapshot !== "string" ||
        !/^[a-f0-9]{64}$/.test(fundingSnapshot) || !Number.isSafeInteger(cardDuePence) || cardDuePence < 0 ||
        !Number.isSafeInteger(creditAppliedPence) || creditAppliedPence < 0 || !Number.isSafeInteger(cardDuePence + creditAppliedPence) ||
        !validRecoveryItems(oldItems) || !validRecoveryItems(newItems) ||
        newItems.length > 256 || (request.operation === "reserveAddition" ? newItems.length <= oldItems.length : oldItems.length !== newItems.length)) return { status: "offline" };
    const replacement = request.operation === "reserveAddition" ? request.args.replaces : undefined;
    if (replacement && (!pattern.test(replacement.requestId) || requestId !== `${replacement.requestId}_credit` ||
        !/^[a-f0-9]{64}$/.test(replacement.fingerprint) || !/^cs_\w+$/.test(replacement.sessionId) ||
        replacement.sessionStatus !== "expired" || replacement.paymentStatus !== "unpaid" || creditAppliedPence <= 0))
      return { status: "offline" };
  }
  if (request.operation === "bindExtensionPayment" || request.operation === "releaseExtension" ||
      request.operation === "bindAdditionPayment" || request.operation === "releaseAddition") {
    const { requestId, fingerprint } = request.args;
    const pattern = request.operation === "bindAdditionPayment" || request.operation === "releaseAddition" ? /^addition_[\w.-]{16,}$/ : /^extension_[\w.-]{16,}$/;
    if (typeof requestId !== "string" || requestId.length > 255 || !pattern.test(requestId) ||
        typeof fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(fingerprint)) return { status: "offline" };
  }
  if (request.operation === "findActiveSplitEvidence" && (!validRecoveryItems(request.args.oldItems) || !validRecoveryItems(request.args.newItems) || !Number.isSafeInteger(request.args.bookingRevision) || request.args.bookingRevision < 1 || !Number.isSafeInteger(request.args.exchangeAt) || request.args.exchangeAt < 1)) return { status: "offline" };
  if (request.operation === "acquireActiveSplit" && (!validRecoveryItems(request.args.oldItems) || !validRecoveryItems(request.args.newItems) || !Number.isSafeInteger(request.args.bookingRevision) || request.args.bookingRevision < 1 || !Number.isSafeInteger(request.args.exchangeAt) || request.args.exchangeAt < 1 || !Array.isArray(request.args.attestationIds) || request.args.attestationIds.length < 1 || request.args.attestationIds.length > 256 || new Set(request.args.attestationIds).size !== request.args.attestationIds.length || request.args.attestationIds.some(id => typeof id !== "string" || !id || id.length > 255))) return { status: "offline" };
  if ((request.operation === "acquire" || request.operation === "acquirePaidBooking" || request.operation === "reserveBooking" || request.operation === "inspectNoHandoverAllocation" || request.operation === "releaseNoHandoverAllocation") && !validRecoveryItems(request.args.items)) return { status: "offline" };
  if (request.operation === "reserveBooking" && (request.args.requestId !== `booking_${request.args.bookingId}` || !Number.isSafeInteger(request.args.bookingRevision) || request.args.bookingRevision < 0)) return { status:"offline" };
  if ((request.operation === "bindBookingReservation" || request.operation === "releaseBookingReservation") && (!request.args.requestId.startsWith("booking_") || !request.args.fingerprint || !request.args.sessionId || request.operation === "releaseBookingReservation" && (request.args.sessionStatus !== "expired" || request.args.paymentStatus !== "unpaid"))) return { status:"offline" };
  if (request.operation === "acquireZero" && (!validRecoveryItems(request.args.oldItems) || !validRecoveryItems(request.args.newItems))) return { status: "offline" };
  if (request.operation === "releaseBooking" && request.args.reason !== "booking_cancelled" && request.args.reason !== "booking_returned") return { status: "offline" };
  if (request.operation === "checkRecoveryFenceSet" && !validRecoveryFenceSet(request.args)) return { status: "offline" };
  if (request.operation === "stageRecoveryFirstImport" || request.operation === "reserveRecoveryFirstImport" || request.operation === "ackRecoveryReservation" || request.operation === "prepareRecoveryRelease") {
    if (!validRecoveryArgs(request.args) || ((request.operation === "ackRecoveryReservation" || request.operation === "prepareRecoveryRelease") && (!Number.isSafeInteger(request.args.siteGeneration) || request.args.siteGeneration < 1))) return { status: "offline" };
    if (request.operation === "prepareRecoveryRelease" && !validReleaseIdentity(request.args)) return { status: "offline" };
  }
  if (!config.enabled || !config.managerUrl || !config.secret || config.secret.length < 32) return { status: "offline" };
  let url: string;
  try { url = endpoint(config.managerUrl); } catch { return { status: "offline" }; }
  const body = JSON.stringify({ version: 1, ...request });
  if (new TextEncoder().encode(body).length > MAX_RESPONSE) return { status: "offline" };
  try {
    const response = await (config.fetcher ?? fetch)(url, { method: "POST", redirect: "error", headers: { "content-type": "application/json", "x-shared-stock-token": config.secret }, body, signal: AbortSignal.timeout(config.timeoutMs ?? 15000) });
    if (!response.ok) {
      if (response.status !== 409) return { status: "unknown" };
      try {
        const rejection = JSON.parse(await boundedText(response));
        if (request.operation === "acquirePaidBooking" && rejection && Object.keys(rejection).sort().join(",") === "error,ok" && rejection.ok === false && rejection.error === "capacity_conflict") return { status: "capacity_conflict" };
        if (rejection && Object.keys(rejection).sort().join(",") === "error,operation,version" &&
          rejection.version === 1 && rejection.operation === request.operation && rejection.error === "capacity_conflict" &&
          ["acquire", "acquirePaidBooking", "reserveBooking", "acquireActiveSplit", "reserveExtension", "bindExtensionPayment", "reserveAddition", "bindAdditionPayment", "beginExecution", "checkExecution"].includes(request.operation)) {
          return { status: "capacity_conflict" };
        }
      } catch {}
      return { status: "unknown" };
    }
    const receipt = JSON.parse(await boundedText(response));
    if (!validReceipt(request, receipt)) return { status: "unknown" };
    // Paid-claim and terminal-release endpoints use a compact top-level
    // response envelope; legacy swap operations return their result nested.
    return { status: "confirmed", result: request.operation === "acquirePaidBooking" || request.operation === "releaseBooking" || request.operation === "inspectNoHandoverAllocation" || request.operation === "releaseNoHandoverAllocation" || request.operation === "checkRecoveryFenceSet" || request.operation === "stageRecoveryFirstImport" || request.operation === "reserveRecoveryFirstImport" || request.operation === "ackRecoveryReservation" || request.operation === "prepareRecoveryRelease" ? receipt : receipt.result };
  } catch { return { status: "unknown" }; }
}
