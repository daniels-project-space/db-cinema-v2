export function newGuestBasketNonce(browserCrypto:Pick<Crypto,"getRandomValues">|undefined):string {
  if(!browserCrypto?.getRandomValues)throw Error("Secure basket creation is unavailable in this browser.");
  const bytes=browserCrypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes,byte=>byte.toString(16).padStart(2,"0")).join("");
}
