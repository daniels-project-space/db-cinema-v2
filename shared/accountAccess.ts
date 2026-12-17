export type AccountAccessSection = "chat" | "review" | "verification" | "invoices";

/** Public recovery copy and fixed, own-rental destinations; never display provider stack traces. */
export function accountAccessDestination(bookingId?:string,next?:string|null){
 if(next==="invoices")return "/account#invoices";
 if(next==="chat")return bookingId?`/account?rental=${encodeURIComponent(bookingId)}#chat`:"/account?conversation=general#chat";
 if(next==="review"&&bookingId){const id=encodeURIComponent(bookingId);return `/account?rental=${id}&review=1#rental-review-${id}`;}
 if(!bookingId)return "/account";
 return next==="verification"?`/account/verification/${encodeURIComponent(bookingId)}`:`/account?rental=${encodeURIComponent(bookingId)}#chat`;
}
export function accountAccessTarget(search:string,hash:string): {next?:AccountAccessSection;bookingId?:string} {
 const params=new URLSearchParams(search),bookingId=params.get("rental")||undefined;
 if(params.get("review")==="1"&&bookingId)return {next:"review",bookingId};
 if(params.get("next")==="verification"&&bookingId)return {next:"verification",bookingId};
 if(params.get("next")==="review"&&bookingId)return {next:"review",bookingId};
 if(params.get("next")==="invoices"||hash.toLowerCase()==="#invoices")return {next:"invoices"};
 if(params.get("next")==="chat"||hash.toLowerCase()==="#chat")return {next:"chat",...(bookingId?{bookingId}:{})};
 return {};
}
export function accountResetDestination(search:string,hash:string){
 const target=accountAccessTarget(search,hash),params=new URLSearchParams({purpose:"reset"});
 if(target.next)params.set("next",target.next);
 if(target.bookingId)params.set("rental",target.bookingId);
 return `/account/setup?${params}`;
}
export function accountAccessError(error:unknown){
 const code=(error as {data?:{code?:string}})?.data?.code;
 if(code==="ACCESS_LINK_EXPIRED")return "This link has expired or has already been used. Request a new sign-in link.";
 if(code==="ACCESS_LINK_INVALID")return "This sign-in link is invalid. Request a new sign-in link.";
 if(code==="ACCOUNT_BLOCKED")return "Please contact DB Cinema Rentals for help with your account.";
 return "We couldn’t open this sign-in link. Please try again or request a new link.";
}
