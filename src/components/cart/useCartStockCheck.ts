"use client";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {useAction,useQueries,useMutation} from "convex/react";
import type { RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {api} from "@cvx/_generated/api";
import {dayMs} from "@/lib/dates";
import {CHECKOUT_READ_TIMEOUT_MS, withCheckoutReadDeadline} from "@/lib/withCheckoutReadDeadline";
import { recordUnavailableDemand } from "@/lib/demandTracking";
import type {CartItem} from "./CartProvider";
import { RENTAL_DRAFT_RELEASE_READY } from "../../../shared/rentalAgreementRelease";
import { CART_STOCK_SYNC_MAX_AGE_MS } from "../../../shared/cartStockFreshness";

type Availability=Record<string,{available:number;demanded:number;ok:boolean|null;stockStatus?:string}>;
type StockLine={available:number;demanded:number;ok:boolean|null;stockStatus?:string};
type Receipt={checkedAt:number;availability:Availability;lines:StockLine[]};
type State={key:string;phase:"checking"|"ready"|"error";receipt:Receipt|null};

function confirmedStockLine(line: StockLine | undefined, demanded: number): boolean {
  return !!line && typeof line.ok === "boolean" && Number.isSafeInteger(line.available) && line.available >= 0
    && line.demanded === demanded && (!line.ok || line.available > 0);
}

function mergeStockLine(receipt: StockLine, live?: StockLine): StockLine {
  if (!live || !confirmedStockLine(live, receipt.demanded) || live.stockStatus === "refresh_required") {
    return { ...receipt, available: 0, ok: null, stockStatus: "refresh_required" };
  }
  return {
    ...receipt,
    available: Math.min(receipt.available, live.available),
    ok: receipt.ok === true && live.ok === true,
    stockStatus: live.stockStatus,
  };
}

export function useCartStockCheck(items:Array<Pick<CartItem,"listingId"|"start"|"end"|"pickupTime"|"returnTime"> & {title?:string}>) {
  const key=JSON.stringify(items.map(i=>({listingId:i.listingId,start:dayMs(i.start),end:dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime})));
  const missingTimeItems=items.flatMap((item,index)=>!item.pickupTime||!item.returnTime?[item.title?.trim()||`Item ${index+1}`]:[]);
  const needsTimes=missingTimeItems.length>0;
  const invalidTimeOrder=items.some(item=>!!item.pickupTime&&!!item.returnTime&&item.start===item.end&&item.returnTime<=item.pickupTime);
  const blockedForTimes=needsTimes||invalidTimeOrder;
  const track=useMutation(api.analytics.track);
  const refresh=useAction(api.sync.refreshCartStock);
  const [restartSubscription, setRestartSubscription] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const subscriptions = useMemo((): RequestForQueries => {
    if (!RENTAL_DRAFT_RELEASE_READY || key === "[]" || blockedForTimes || restartSubscription) return {};
    return { stock: { query: api.availability.forCartLines, args: { items: JSON.parse(key), ...(readAttempt ? { readAttempt } : {}) } } };
  }, [key, blockedForTimes, restartSubscription, readAttempt]);
  const [timedOutSubscription, setTimedOutSubscription] = useState<RequestForQueries | null>(null);
  const liveResult: FunctionReturnType<typeof api.availability.forCartLines> | Error | undefined = useQueries(subscriptions).stock;
  const failedResult = liveResult instanceof Error;
  const live = failedResult ? undefined : liveResult;
  const liveQueryFailed = failedResult || (liveResult === undefined && timedOutSubscription === subscriptions);
  useEffect(() => {
    if (!subscriptions.stock || liveResult !== undefined) return;
    setTimedOutSubscription(null);
    const timer = setTimeout(() => setTimedOutSubscription(subscriptions), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [subscriptions, liveResult]);
  const [state,setState]=useState<State|null>(null);
  const scope=useRef({key,request:0});
  const flight=useRef<{key:string;request:number;promise:Promise<Receipt|null>}|null>(null);
  if(scope.current.key!==key){scope.current={key,request:scope.current.request+1};flight.current=null;}
  const recheck=useCallback(async():Promise<Receipt|null>=>{
    if(!RENTAL_DRAFT_RELEASE_READY||key==="[]"||blockedForTimes)return null;
    if(flight.current?.key===key&&flight.current.request===scope.current.request)return flight.current.promise;
    const request=++scope.current.request;
    const current=()=>scope.current.key===key&&scope.current.request===request;
    setState(previous=>({key,phase:"checking",receipt:previous?.key===key?previous.receipt:null}));
    const promise=(async()=>{
      try {
        const requested = JSON.parse(key) as Parameters<typeof refresh>[0]["items"];
        const receipt=await withCheckoutReadDeadline(refresh({items:requested}));
        const demandByListing = new Map<string, number>();
        for (const { listingId } of requested) demandByListing.set(listingId, (demandByListing.get(listingId) ?? 0) + 1);
        if(!Number.isSafeInteger(receipt?.checkedAt)||receipt.checkedAt<1||!receipt.availability||typeof receipt.availability!=="object"||Array.isArray(receipt.availability)||!Array.isArray(receipt.lines)||receipt.lines.length!==requested.length
          || !receipt.lines.every(line => confirmedStockLine(line, 1))
          || ![...demandByListing].every(([listingId, demanded]) => Object.hasOwn(receipt.availability, listingId) && confirmedStockLine(receipt.availability[listingId], demanded))) {
          throw Error("Invalid availability receipt");
        }
        if(!current())return null;
        setState({key,phase:"ready",receipt});return receipt;
      } catch {
        if(current())setState({key,phase:"error",receipt:null});return null;
      } finally {if(current())flight.current=null;}
    })();
    flight.current={key,request,promise};return promise;
  },[key,refresh,blockedForTimes]);
  const liveAvailabilityKey=live?JSON.stringify(live.lines.map(item=>item.ok)):"";
  const liveNeedsRefresh=!!live&&live.lines.some(item=>item.stockStatus==="refresh_required");
  const latestReceipt = useRef<Receipt | null>(null);
  latestReceipt.current = state?.key === key && state.phase === "ready" ? state.receipt : null;
  const previousLive=useRef<{key:string;statuses:(boolean|null)[];needsRefresh:boolean}|null>(null);
  const failedLiveScope = useRef<string | null>(null);
  useEffect(() => {
    if (!liveQueryFailed) return;
    failedLiveScope.current = key;
    scope.current.request++;
    flight.current = null;
    setState({ key, phase: "error", receipt: null });
  }, [key, liveQueryFailed]);
  useEffect(()=>{
    if(!RENTAL_DRAFT_RELEASE_READY||key==="[]"||blockedForTimes)return;
    const check=()=>{if(!document.hidden && failedLiveScope.current !== key)void recheck();};
    // Keep cart availability reasonably fresh without pulling the shared
    // Rental Manager stock snapshot every minute. Checkout still forces a
    // current source read before validating price and taking payment.
    check();const timer=setInterval(check,CART_STOCK_SYNC_MAX_AGE_MS);
    window.addEventListener("focus",check);document.addEventListener("visibilitychange",check);
    return()=>{clearInterval(timer);window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);scope.current.request++;flight.current=null;};
  },[key,recheck,blockedForTimes]);
  useEffect(() => {
    if (restartSubscription) setRestartSubscription(false);
  }, [restartSubscription]);
  const retry = useCallback(async () => {
    if (liveQueryFailed || failedLiveScope.current === key) {
      setReadAttempt(attempt => attempt + 1);
      setRestartSubscription(true);
      return null;
    }
    return recheck();
  }, [key, liveQueryFailed, recheck]);
  useEffect(()=>{
    if(!liveNeedsRefresh||!RENTAL_DRAFT_RELEASE_READY||key==="[]"||blockedForTimes)return;
    void recheck();
  },[key,recheck,blockedForTimes,liveNeedsRefresh]);
  useEffect(()=>{
    if(!liveAvailabilityKey){previousLive.current=null;return;}
    const statuses=JSON.parse(liveAvailabilityKey) as (boolean|null)[];
    const previous=previousLive.current;
    previousLive.current={key,statuses,needsRefresh:liveNeedsRefresh};
    if (failedLiveScope.current === key) {
      failedLiveScope.current = null;
      void recheck();
      return;
    }
    if(!previous||previous.key!==key||liveNeedsRefresh)return;
    const changed=statuses.flatMap((status,index)=>typeof status==="boolean"&&status!==previous.statuses[index]?[index]:[]);
    if(!changed.length&&!previous.needsRefresh)return;
    const observed=statuses;
    const request=scope.current.request;
    const pending=flight.current?.promise;
    void (async()=>{
      const completed = pending ? await pending : null;
      const latest = previousLive.current;
      if(scope.current.key!==key||scope.current.request!==request||latest?.key!==key||latest.needsRefresh)return;
      const recovered = previous.needsRefresh && !completed && !latestReceipt.current && statuses.every(status => typeof status === "boolean");
      const statusChanged = changed.some(index=>latest.statuses[index]===observed[index]);
      if(!recovered&&!statusChanged)return;
      await recheck();
    })();
  },[key,liveAvailabilityKey,liveNeedsRefresh,recheck]);
  const current=state?.key===key?state:null;
  const availability:Availability|undefined=!blockedForTimes&&current?.receipt&&live?Object.fromEntries(
    Object.entries(current.receipt.availability).map(([id,value])=>[id,mergeStockLine(value,live.grouped[id])])
  ):undefined;
  const lineAvailability:StockLine[]|undefined=!blockedForTimes&&current?.receipt&&live&&live.lines.length===items.length
    ? current.receipt.lines.map((value,index)=>mergeStockLine(value,live.lines[index]))
    : undefined;
  useEffect(()=>{
    if(current?.phase!=="ready" || !availability || document.hidden)return;
    const grouped=new Map<string,{item:typeof items[number];qty:number}>();
    for(const [index,item] of items.entries())if(lineAvailability?.[index]?.ok===false){const k=JSON.stringify([item.listingId,item.start,item.end,item.pickupTime,item.returnTime]),prev=grouped.get(k);grouped.set(k,{item,qty:(prev?.qty??0)+1});}
    for(const {item,qty} of grouped.values())void recordUnavailableDemand(track,item,qty).catch(()=>{});
  },[current?.phase,availability,lineAvailability,items,track]);
  const completeAvailability=!!lineAvailability&&lineAvailability.every(item=>typeof item.ok==="boolean")
    &&!!availability&&Object.values(availability).every(item=>typeof item.ok==="boolean");
  const refreshRequired=!!live&&live.lines.some(item=>item.stockStatus==="refresh_required"||item.ok===null);
  const liveMissing=current?.phase==="ready"&&!live&&!liveQueryFailed;
  const invalidLive=current?.phase==="ready"&&!!live&&!completeAvailability;
  const resettingLive = !liveQueryFailed && failedLiveScope.current === key && !live;
  return {availability,lineAvailability,recheck:retry,needsTimes,missingTimeItems,invalidTimeOrder,ready:!items.length||RENTAL_DRAFT_RELEASE_READY&&!blockedForTimes&&!liveQueryFailed&&failedLiveScope.current!==key&&(current?.phase==="ready"&&completeAvailability),checking:RENTAL_DRAFT_RELEASE_READY&&!!items.length&&!blockedForTimes&&(resettingLive||current?.phase==="checking"||!liveQueryFailed&&(!current||liveMissing)),error:RENTAL_DRAFT_RELEASE_READY&&!blockedForTimes&&(liveQueryFailed||current?.phase==="error"&&!resettingLive||invalidLive),refreshRequired};
}
