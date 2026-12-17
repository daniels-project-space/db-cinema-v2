"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";

/** Database writes refresh immediately through Convex. An exact expiry wake
 * covers time-only hold changes; hidden tabs sleep and refresh on return. */
export function useLiveRecommendations(args:any|null){
  const [refresh,setRefresh]=useState(0),lastWake=useRef(0);
  const serializedArgs = args ? JSON.stringify(args) : null;
  const subscriptions = useMemo((): Parameters<typeof useQueries>[0] => {
    if (!serializedArgs) return {};
    return { recommendations: { query: api.liveRecommendations.options, args: { ...JSON.parse(serializedArgs), refresh } } };
  }, [serializedArgs, refresh]);
  const response = useQueries(subscriptions).recommendations;
  const timedOut = useChatReadTimeout(serializedArgs && response === undefined ? JSON.stringify([serializedArgs, refresh]) : null);
  const failed = response instanceof Error || timedOut;
  const result: any = failed ? undefined : response;
  const enabled=!!args,nextRefreshAt=result?.nextRefreshAt;
  const retry=useCallback(()=>{
    const now=Date.now();
    lastWake.current=now;
    setRefresh(previous=>Math.max(now,previous+1));
  },[]);
  useEffect(()=>{
    if(!enabled)return;
    const wake=()=>{const now=Date.now();if(!document.hidden&&now-lastWake.current>1000){lastWake.current=now;setRefresh(now);}};
    const timer=setTimeout(wake,Math.max(1000,(nextRefreshAt??Date.now()+(failed?3000:5*60000))-Date.now()));
    window.addEventListener("focus",wake);document.addEventListener("visibilitychange",wake);
    return()=>{clearTimeout(timer);window.removeEventListener("focus",wake);document.removeEventListener("visibilitychange",wake);};
  },[enabled,nextRefreshAt,failed,refresh]);
  return useMemo(() => {
    if (failed) return { groups: {}, basket: [], selected: [], compatibilityKits: [], selectionOk: null, stockStatus: "refresh_required", retry };
    return result ? { ...result, retry } : result;
  }, [failed, result, retry]);
}
