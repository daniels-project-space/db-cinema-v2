import type { DeliveryDateGroup } from "./deliveryGroups";

const MAX_AGE_MS = 60_000;
const encoder = new TextEncoder();

type Group = DeliveryDateGroup<string, number>;
type PricedGroup = { start:number; end:number; oneWayFee:number; roundTripFee:number };
export type DeliveryPreview = { postcode:string; groups:Group[]; pricedGroups:PricedGroup[]; isLondon:boolean; issuedAt:number };

function encoded(bytes:Uint8Array) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,""); }
function decoded(value:string) { return Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/") + "=".repeat((4-value.length%4)%4)),char=>char.charCodeAt(0)); }
async function key(secret:string) { if (secret.length < 32) throw Error("Delivery preview unavailable."); return crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]); }

const proofNamespace = (groups: readonly Group[]) => groups.some(group => group.itemClocks) ? "dbc-delivery-preview-v2" : "dbc-delivery-preview-v1";

export async function issueDeliveryPreviewProof(secret:string, value:DeliveryPreview) {
  const payload=encoded(encoder.encode(JSON.stringify(value)));
  if (payload.length > 24000) throw Error("Delivery preview unavailable.");
  const signature=new Uint8Array(await crypto.subtle.sign("HMAC",await key(secret),encoder.encode(`${proofNamespace(value.groups)}.${payload}`)));
  return `${payload}.${encoded(signature)}`;
}

export async function verifyDeliveryPreviewProof(secret:string, proof:string, expected:{postcode:string;groups:Group[]}, now:number):Promise<DeliveryPreview|null> {
  try {
    if (typeof proof!=="string" || proof.length > 24100 || !Number.isSafeInteger(now)) return null;
    const parts=proof.split("."); if(parts.length!==2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return null;
    if(!await crypto.subtle.verify("HMAC",await key(secret),decoded(parts[1]),encoder.encode(`${proofNamespace(expected.groups)}.${parts[0]}`))) return null;
    const value:DeliveryPreview=JSON.parse(new TextDecoder().decode(decoded(parts[0])));
    if (!Number.isSafeInteger(value.issuedAt) || value.issuedAt > now || now-value.issuedAt >= MAX_AGE_MS || value.postcode!==expected.postcode || JSON.stringify(value.groups)!==JSON.stringify(expected.groups) || typeof value.isLondon!=="boolean" || !Array.isArray(value.pricedGroups) || value.pricedGroups.length!==expected.groups.length) return null;
    if (value.pricedGroups.some((group,index)=>group.start!==expected.groups[index].start || group.end!==expected.groups[index].end || !Number.isSafeInteger(group.oneWayFee) || group.oneWayFee<0 || !Number.isSafeInteger(group.roundTripFee) || group.roundTripFee<0)) return null;
    return value;
  } catch { return null; }
}
