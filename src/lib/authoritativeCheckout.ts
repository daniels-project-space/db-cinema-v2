type Line = { key:string; listingId:string; start:string; end:string; pickupTime?:string; returnTime?:string; offerType?:string };
type Membership = { tier:string; intro:string };
type Basket = { revision:number; fingerprint:string; snapshot:{items:Line[];promo:string|null;membership:Membership|null} };
type Prepared = { capability:string; basket:Basket };

export async function prepareAuthoritativeCheckout(input:{
  items:Line[]; promo:string|null; membership:Membership|null; token:string|null; quoteProof:string; membershipRequestId:string|null; leaseId:string;
  prepare:()=>Promise<Prepared>;
  execute:(capability:string,revision:number,requestId:string,command:{type:"membership";membership:Membership|null})=>Promise<{basket:Basket}>;
  accept:(args:{token:string;revision:number;fingerprint:string;quoteProof:string;termsVersion:string;requestId:string;leaseId:string;tier:string;intro:string})=>Promise<unknown>;
  termsVersion:string; requestId:()=>string; isCurrent:()=>boolean;
}) {
  if (input.membership && (!input.token || !input.membershipRequestId)) throw Error("Sign in and accept membership terms before selecting a plan.");
  if (!input.quoteProof || !input.isCurrent()) throw Error("Your quote changed. Review it before paying.");
  const normalized = (lines:Line[]) => lines.map(line=>JSON.stringify([line.key,line.listingId,line.start,line.end,line.pickupTime??null,line.returnTime??null,line.offerType??null])).sort();
  const current = await input.prepare();
  if (!input.isCurrent() || JSON.stringify(normalized(current.basket.snapshot.items)) !== JSON.stringify(normalized(input.items)) || current.basket.snapshot.promo !== input.promo) throw Error("Your basket changed. Review it before paying.");
  let basket = current.basket;
  if (JSON.stringify(basket.snapshot.membership) !== JSON.stringify(input.membership)) {
    const updated = await input.execute(current.capability, basket.revision, input.requestId(), {type:"membership",membership:input.membership});
    basket = updated.basket;
  }
  if (!input.isCurrent()) throw Error("Your quote changed. Review it before paying.");
  if (input.membership) {
    await input.accept({token:input.token!,revision:basket.revision,fingerprint:basket.fingerprint,quoteProof:input.quoteProof,termsVersion:input.termsVersion,requestId:input.membershipRequestId!,leaseId:input.leaseId,tier:input.membership.tier,intro:input.membership.intro});
  }
  if (!input.isCurrent()) throw Error("Your quote changed. Review it before paying.");
  return {capability:current.capability,leaseId:input.leaseId,revision:basket.revision,fingerprint:basket.fingerprint};
}
