import { downgradeCanonical } from "./activeExchangeDowngradeProof";

type Binding = {requestId:string;fingerprint:string;receipt:string};
type Health = Omit<Binding,"receipt"> & {conversionReceipt:string;version:1;kind:"active_exchange_downgrade_status";bookingState:"original"|"applied";
  stockRevision:number;checkedAt:number;expiresAt:number};
const domain="dbc-active-exchange-downgrade-status-v1\0";
function requireHealth(ok:unknown):asserts ok {if(!ok)throw Error("Downgrade manager status needs review.");}

export async function verifyDowngradeManagerHealth(value:unknown,expected:Binding,secret:string,now=Date.now()):Promise<Health>{
  requireHealth(typeof secret==="string"&&new TextEncoder().encode(secret).length>=32&&value&&typeof value==="object");
  const response=value as {payload?:Health;signature?:string};
  requireHealth(Object.keys(response).sort().join(",")==="payload,signature"&&response.payload&&
    typeof response.signature==="string"&&/^[a-f0-9]{64}$/.test(response.signature));
  const p=response.payload;
  requireHealth(Object.keys(p).sort().join(",")==="bookingState,checkedAt,conversionReceipt,expiresAt,fingerprint,kind,requestId,stockRevision,version"&&
    p.version===1&&p.kind==="active_exchange_downgrade_status"&&p.requestId===expected.requestId&&
    p.fingerprint===expected.fingerprint&&p.conversionReceipt===expected.receipt&&
    (p.bookingState==="original"||p.bookingState==="applied")&&Number.isSafeInteger(p.stockRevision)&&p.stockRevision>0&&
    Number.isSafeInteger(p.checkedAt)&&p.checkedAt>0&&p.checkedAt<=now&&p.expiresAt===p.checkedAt+10000&&now<p.expiresAt);
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const signature=Uint8Array.from(response.signature.match(/../g)!,pair=>parseInt(pair,16));
  const bytes=new TextEncoder().encode(domain+JSON.stringify(downgradeCanonical(p)));
  requireHealth(await crypto.subtle.verify("HMAC",key,signature,bytes));
  return p;
}
