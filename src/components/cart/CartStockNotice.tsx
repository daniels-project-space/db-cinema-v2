"use client";
export function CartStockNotice({checking,error,onRetry,needsTimes=false,invalidTimeOrder=false,ready=false,hasUnavailableListings=false,alternativesHref}:{checking:boolean;error:boolean;onRetry:()=>void;needsTimes?:boolean;missingItems?:string[];invalidTimeOrder?:boolean;ready?:boolean;hasUnavailableListings?:boolean;alternativesHref?:string}) {
  const timeMessages=[needsTimes?"Exact pickup and return times are set at checkout.":"",invalidTimeOrder?"For a same-day rental, return must be later than pickup.":""].filter(Boolean);
  const message=hasUnavailableListings?"Some gear in your kit can’t be rented for this booking. Replace or remove it to continue.":alternativesHref?"Some gear is unavailable for these dates.":timeMessages.length?timeMessages.join(" "):error?"Availability could not be checked.":checking?"Checking current availability…":ready?"Availability checked.":"Availability will update when the check finishes.";
  return <div data-testid="cart-stock-check" className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${error||invalidTimeOrder?"text-amber-200":"text-white/50"}`} role={error||invalidTimeOrder?"alert":"status"}>
    <span>{message}</span>
    {alternativesHref&&<a href={alternativesHref} className="inline-flex min-h-11 items-center rounded-lg border border-current px-3 font-medium text-amber-100 hover:bg-white/[.06] focus-visible:outline focus-visible:outline-2">See alternatives</a>}
    {(error||ready&&!alternativesHref)&&!needsTimes&&!invalidTimeOrder&&<button type="button" disabled={checking} onClick={onRetry} className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-lg border border-current px-3 font-medium transition hover:bg-white/[.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-40">{error?"Try again":"Check again"}</button>}
  </div>;
}
