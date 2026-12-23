// Server-only counterpart of the isolated Manager candidate. Never accept proof
// fields from a renter or sign them without independently verified provider data.
export type DowngradeProofPayload = {
  version: 1; kind: "active_exchange_downgrade_refund_proof";
  requestId: string; fingerprint: string; bookingId: string; bookingRevision: number;
  stockRevision: number; decisionReceipt: string; executionReceipt: string;
  quoteFingerprint: string; handoverReceipt: string; operationId: string;
  refundId: string; paymentIntentId: string; amountPence: number;
  currency: "gbp"; livemode: boolean; merchantAccountId: string;
  issuedAt: number; expiresAt: number;
};

export function downgradeCanonical(value: unknown): any {
  if (Array.isArray(value)) return value.map(downgradeCanonical);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.keys(value).sort().map(key => [key, downgradeCanonical((value as Record<string,unknown>)[key])]),
  );
  return value;
}
const encode = (value: unknown) => JSON.stringify(downgradeCanonical(value));
function requireProof(condition: unknown): asserts condition {
  if (!condition) throw Error("Downgrade conversion needs review.");
}
function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
async function keyFor(secret: string) {
  requireProof(typeof secret === "string" && new TextEncoder().encode(secret).length >= 32);
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
const proofDomain = "dbc-active-exchange-downgrade-proof-v1\0";
const receiptDomain = "dbc-active-exchange-downgrade-conversion-v1\0";

export function validDowngradeProofPayload(value: unknown, now = Date.now()): value is DowngradeProofPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as DowngradeProofPayload;
  const keys = ["version","kind","requestId","fingerprint","bookingId","bookingRevision","stockRevision","decisionReceipt",
    "executionReceipt","quoteFingerprint","handoverReceipt","operationId","refundId","paymentIntentId","amountPence",
    "currency","livemode","merchantAccountId","issuedAt","expiresAt"];
  if (Object.keys(p).length !== keys.length || keys.some(k => !(k in p))) return false;
  const positive = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0;
  const bounded = (s: unknown, max: number) => typeof s === "string" && s.length > 0 && s.length <= max;
  return p.version === 1 && p.kind === "active_exchange_downgrade_refund_proof" &&
    /^exchange_[A-Za-z0-9]{10,100}$/.test(p.requestId) && bounded(p.fingerprint, 16384) &&
    bounded(p.bookingId, 255) && positive(p.bookingRevision) && positive(p.stockRevision) &&
    bounded(p.decisionReceipt, 32768) && bounded(p.executionReceipt, 65536) &&
    bounded(p.quoteFingerprint, 32000) && bounded(p.handoverReceipt, 32768) &&
    bounded(p.operationId, 255) && /^re_[A-Za-z0-9]+$/.test(p.refundId) &&
    /^pi_[A-Za-z0-9]+$/.test(p.paymentIntentId) && positive(p.amountPence) &&
    p.currency === "gbp" && typeof p.livemode === "boolean" && /^acct_[A-Za-z0-9]+$/.test(p.merchantAccountId) &&
    positive(p.issuedAt) && positive(p.expiresAt) && p.expiresAt === p.issuedAt + 60000 &&
    p.issuedAt <= now && now < p.expiresAt;
}
export async function signDowngradeProof(payload: DowngradeProofPayload, secret: string) {
  requireProof(validDowngradeProofPayload(payload));
  const signature = await crypto.subtle.sign("HMAC", await keyFor(secret),
    new TextEncoder().encode(proofDomain + encode(payload)));
  return { payload, signature: hex(signature) };
}

export async function verifyFreshDowngradeProof(value:unknown, secret:string):Promise<DowngradeProofPayload> {
  requireProof(value&&typeof value==="object");
  const {payload,signature}=value as {payload:unknown;signature:unknown};
  requireProof(validDowngradeProofPayload(payload)&&typeof signature==="string"&&/^[a-f0-9]{64}$/.test(signature));
  const bytes=Uint8Array.from(signature.match(/../g)!,pair=>parseInt(pair,16));
  requireProof(await crypto.subtle.verify("HMAC",await keyFor(secret),bytes,new TextEncoder().encode(proofDomain+encode(payload))));
  return payload;
}

// A valid signature alone is insufficient. Every stable field must match the
// frozen request and the provider-verified proof used for this conversion.
export async function verifyDowngradeConversionReceipt(result: unknown, proof: DowngradeProofPayload, secret: string,
  expectedWindows: Array<{managerItemId:string;start:number;end:number;quantity:number}>) {
  requireProof(result && typeof result === "object");
  const response = result as {receipt?:unknown;signature?:unknown;replayed?:unknown};
  requireProof(typeof response.receipt === "string" && response.receipt.length <= 200000 &&
    typeof response.signature === "string" && /^[a-f0-9]{64}$/.test(response.signature) && typeof response.replayed === "boolean");
  let receipt: any; try { receipt = JSON.parse(response.receipt); } catch { throw Error("Downgrade conversion needs review."); }
  requireProof(receipt && typeof receipt === "object" && !Array.isArray(receipt));
  const { appliedAt, windows, ...stable } = receipt;
  const expected = {version:1,kind:"active_exchange_downgrade_conversion",requestId:proof.requestId,
    fingerprint:proof.fingerprint,bookingId:proof.bookingId,bookingRevision:proof.bookingRevision+1,
    stockRevision:proof.stockRevision,decisionReceipt:proof.decisionReceipt,executionReceipt:proof.executionReceipt,
    quoteFingerprint:proof.quoteFingerprint,handoverReceipt:proof.handoverReceipt,operationId:proof.operationId,
    refundId:proof.refundId,paymentIntentId:proof.paymentIntentId,amountPence:proof.amountPence,
    currency:proof.currency,livemode:proof.livemode,merchantAccountId:proof.merchantAccountId};
  requireProof(encode(stable) === encode(expected) && Number.isSafeInteger(appliedAt) && appliedAt > 0 &&
    appliedAt <= Date.now() && Array.isArray(windows) && windows.length > 0 && windows.length <= 256 && windows.every((row:any) =>
      row && Object.keys(row).length===4 && typeof row.managerItemId === "string" && row.managerItemId.length>0 &&
      Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end) && row.end>row.start && Number.isSafeInteger(row.quantity) && row.quantity>0) &&
    Array.isArray(expectedWindows) && encode(windows) === encode(expectedWindows));
  const signature=Uint8Array.from(response.signature.match(/../g)!, pair=>parseInt(pair,16));
  const valid=await crypto.subtle.verify("HMAC",await keyFor(secret),signature,new TextEncoder().encode(receiptDomain+encode(receipt)));
  requireProof(valid);
  return {receipt:response.receipt,signature:response.signature,replayed:response.replayed,windows};
}
