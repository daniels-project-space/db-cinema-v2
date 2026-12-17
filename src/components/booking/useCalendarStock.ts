"use client";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {useAction,useQueries,type RequestForQueries} from "convex/react";
import {api} from "@cvx/_generated/api";
import {dayMs} from "@/lib/dates";
import {useChatReadTimeout} from "@/lib/useChatReadTimeout";
import type {CartItem} from "../cart/CartProvider";
type CalendarDay = {available:number;ok:boolean;partial?:boolean;stockStatus?:string};
type Days = Record<string, CalendarDay>;
const opensDate = (previous: CalendarDay | undefined, current: CalendarDay | undefined) =>
  !!previous && (!previous.ok || previous.stockStatus === "refresh_required") && !!current?.ok && current.stockStatus !== "refresh_required";
export function useCalendarStock(listingId:string,month:Date,items:Pick<CartItem,"listingId"|"start"|"end"|"pickupTime"|"returnTime">[],marketing:boolean,rangeStart:string|null){
  const key=JSON.stringify({listingId,monthStart:Date.UTC(month.getFullYear(),month.getMonth(),1),...(rangeStart?{rangeStart:dayMs(rangeStart)}:{}),items:items.map(i=>({listingId:i.listingId,start:dayMs(i.start),end:dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime}))});
  const [restartSubscription, setRestartSubscription] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const subscriptions = useMemo((): RequestForQueries => marketing || restartSubscription
    ? {} : {calendar: {query: api.availability.forCalendar, args: {...JSON.parse(key), ...(readAttempt ? {readAttempt} : {})}}}, [key, marketing, readAttempt, restartSubscription]);
  const liveResult: Days | Error | undefined = useQueries(subscriptions).calendar;
  const liveTimedOut = useChatReadTimeout(!marketing && !restartSubscription && liveResult === undefined
    ? JSON.stringify([key, readAttempt])
    : null);
  const liveFailed = !marketing && (liveResult instanceof Error || liveTimedOut);
  const live = liveResult instanceof Error ? undefined : liveResult;
  const refresh=useAction(api.sync.refreshCalendarStock);
  const [state,setState]=useState<{visit:number;phase:"checking"|"ready"|"error";days?:Days}|null>(null);
  const scope=useRef({key,marketing,visit:0,generation:0});
  const flight=useRef<{key:string;generation:number}|null>(null);
  const failedScope = useRef<string | null>(null);
  const liveAvailabilityKey = JSON.stringify(live ?? null);
  const previousLive = useRef<{key:string;days:Days} | null>(null);
  if(scope.current.key!==key || scope.current.marketing!==marketing) {
    scope.current={key,marketing,visit:scope.current.visit+1,generation:scope.current.generation+1};
    failedScope.current=null;
    previousLive.current=null;
  }
  const visit = scope.current.visit;
  const retry=useCallback(async()=>{
    if(marketing||scope.current.visit!==visit||flight.current?.key===key&&flight.current.generation===scope.current.generation)return;
    const generation=++scope.current.generation;
    flight.current={key,generation};
    setState(previous => ({visit, phase:"checking", days:previous?.visit === visit ? previous.days : undefined}));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try{
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Calendar stock check timed out")), 20_000);
      });
      const receipt=await Promise.race([refresh(JSON.parse(key)),deadline]);
      if(scope.current.visit===visit&&scope.current.generation===generation)setState({visit,phase:"ready",days:receipt.days});
    }catch{
      if(scope.current.visit===visit&&scope.current.generation===generation)
        setState(previous => ({visit, phase:"error", days:previous?.visit === visit ? previous.days : undefined}));
    }
    finally{
      clearTimeout(timer);
      if(flight.current?.key===key&&flight.current.generation===generation)flight.current=null;
    }
  },[key,marketing,refresh,visit]);
  useEffect(() => {
    if (liveFailed) {
      failedScope.current = key;
      scope.current.generation++;
      setState(previous => ({visit, phase:"error", days:previous?.visit === visit ? previous.days : undefined}));
    } else if (live && failedScope.current === key) {
      failedScope.current = null;
      void retry();
    }
  }, [key, live, liveFailed, retry, visit]);
  useEffect(() => {
    if (restartSubscription) setRestartSubscription(false);
  }, [restartSubscription]);
  const retryCalendar = useCallback(async () => {
    if (liveFailed) {
      if (restartSubscription) return;
      setRestartSubscription(true);
      setReadAttempt(attempt => attempt + 1);
      setState(previous => ({visit, phase:"checking", days:previous?.visit === visit ? previous.days : undefined}));
      return;
    }
    if (failedScope.current === key) return;
    await retry();
  }, [key, liveFailed, restartSubscription, retry, visit]);
  useEffect(()=>{if(marketing)return;const check=()=>{if(!document.hidden&&failedScope.current!==key)void retry();};check();const timer=setInterval(check,60000);window.addEventListener("focus",check);document.addEventListener("visibilitychange",check);return()=>{clearInterval(timer);window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);scope.current.generation++;};},[key,retry,marketing]);
  const current=state?.visit===visit?state:null;
  const readyDays = current?.phase === "ready" ? current.days : undefined;
  const releaseScope = useRef<{visit:number;days:Set<string>} | null>(null);
  if (releaseScope.current?.visit !== visit) releaseScope.current = {visit, days:new Set()};
  useEffect(() => {
    const observed = JSON.parse(liveAvailabilityKey) as Days | null;
    if (!observed || document.hidden) return;
    const previous = previousLive.current;
    previousLive.current = {key, days:observed};
    const pending = releaseScope.current;
    if (!pending || pending.visit !== visit) return;
    for (const [day, result] of Object.entries(observed)) {
      if (previous?.key === key && opensDate(previous.days[day], result)) pending.days.add(day);
      if (!result.ok || result.stockStatus === "refresh_required" || readyDays?.[day]?.ok &&
          readyDays[day].stockStatus !== "refresh_required") pending.days.delete(day);
    }
    // Let an existing refresh complete. If it observed older stock, one
    // follow-up read confirms the transition without overlapping requests.
    if (readyDays && pending.days.size) {
      pending.days.clear();
      void retry();
    }
  }, [key, liveAvailabilityKey, readyDays, retry, visit]);
  const unconfirmed = new Set<string>();
  const checkedDays = Object.entries(current?.days ?? {});
  for (const [day, result] of checkedDays)
    if (result.stockStatus === "refresh_required") unconfirmed.add(day);
  for (const [day, result] of Object.entries(live ?? {})) {
    if (result.stockStatus === "refresh_required") unconfirmed.add(day);
  }
  const recoveringLiveRead = failedScope.current === key && current?.phase === "checking";
  const stockUnknown=unconfirmed.size>0 && !recoveringLiveRead;
  const ready=marketing||(!liveFailed&&failedScope.current!==key&&current?.phase==="ready"&&!!live&&checkedDays.some(([day])=>!unconfirmed.has(day)));
  const unavailable=new Set<string>();
  if(!marketing) {
    for (const [day, result] of checkedDays)
      if (!unconfirmed.has(day) && (!result.ok || (live && !live[day]?.ok))) unavailable.add(day);
    for (const [day, result] of Object.entries(live ?? {}))
      if (!unconfirmed.has(day) && result.ok === false) unavailable.add(day);
  }
  const partial=new Set<string>();
  if(ready&&!marketing)for(const [day,result]of Object.entries(live??{}))if(!unconfirmed.has(day)&&result.ok&&result.partial)partial.add(day);
  return {partial,ready,error:!marketing&&(liveFailed||current?.phase==="error"),unavailable,unconfirmed,retry:retryCalendar,refreshRequired:stockUnknown};
}
