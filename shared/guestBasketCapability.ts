const MAX_LIFETIME_MS = 30 * 86400000;
const CAPABILITY_PATTERN = /^([a-f0-9]{64})\.([1-9]\d{0,15})\.([a-f0-9]{64})$/;

async function signature(secret:string, nonce:string, expiresAt:number) {
  if(typeof secret!=="string"||secret.length<32)throw Error("Basket capability signing is unavailable.");
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const bytes=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(`dbc-guest-capability-v1:${nonce}:${expiresAt}`));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,"0")).join("");
}

export async function issueGuestBasketCapability(secret:string,nonce:string,now:number) {
  if(!/^[a-f0-9]{64}$/.test(nonce)||!Number.isSafeInteger(now)||now<1||now>Number.MAX_SAFE_INTEGER-MAX_LIFETIME_MS)throw Error("Invalid basket capability request.");
  const expiresAt=now+MAX_LIFETIME_MS;
  return {capability:`${nonce}.${expiresAt}.${await signature(secret,nonce,expiresAt)}`,expiresAt};
}

export async function verifyGuestBasketCapability(secret:string,capability:string,now:number) {
  if(typeof capability!=="string"||!Number.isSafeInteger(now)||now<1)return null;
  const match=CAPABILITY_PATTERN.exec(capability);if(!match)return null;
  const expiresAt=Number(match[2]);if(!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>MAX_LIFETIME_MS)return null;
  const expected=await signature(secret,match[1],expiresAt);let difference=0;
  for(let index=0;index<expected.length;index++)difference|=expected.charCodeAt(index)^match[3].charCodeAt(index);
  return difference===0?{nonce:match[1],expiresAt}:null;
}
