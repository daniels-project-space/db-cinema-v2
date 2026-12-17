"use client";

import { useEffect, useState, type RefObject } from "react";
import { conservativeServerTime } from "./offerClock";

export function useConservativeServerClock(serverNow: number | undefined, identity: string, liveRead?: RefObject<(() => number | null) | null>): number | null {
  const [observation, setObservation] = useState<{ identity: string; serverNow: number; monotonic: number; wall: number } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (typeof serverNow !== "number" || !Number.isFinite(serverNow)) { setObservation(null); return; }
    setObservation({ identity, serverNow, monotonic: performance.now(), wall: Date.now() });
  }, [identity, serverNow]);
  useEffect(() => {
    if (!observation || observation.identity !== identity || observation.serverNow !== serverNow) return;
    const refresh = () => setTick(value => value + 1);
    const timer = window.setInterval(refresh, 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [identity, observation, serverNow]);
  const read = () => observation && observation.identity === identity && observation.serverNow === serverNow
    ? conservativeServerTime(observation.serverNow, observation.monotonic, observation.wall, performance.now(), Date.now())
    : null;
  if (liveRead) liveRead.current = read;
  return read();
}
