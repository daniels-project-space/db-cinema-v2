"use client";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { londonDateIso } from "./dates";
import { parseShootDates, SHOOT_DATES_STORAGE_KEY, type ShootDates } from "./shootDates";

const listeners = new Set<() => void>();
/** Used only when this browser refuses localStorage writes. */
let unsavedRaw: string | null | undefined;

function readRaw(): string | null {
  if (unsavedRaw !== undefined) return unsavedRaw;
  try {
    return window.localStorage.getItem(SHOOT_DATES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === SHOOT_DATES_STORAGE_KEY) listener(); };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Saved shoot window for one-off reads such as a listing's first render. */
export function readStoredShootDates(): ShootDates | null {
  return parseShootDates(readRaw(), londonDateIso());
}

export function useShootDates() {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const dates = useMemo(() => parseShootDates(raw, londonDateIso()), [raw]);
  const setDates = useCallback((next: ShootDates | null) => {
    try {
      if (next) window.localStorage.setItem(SHOOT_DATES_STORAGE_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(SHOOT_DATES_STORAGE_KEY);
      unsavedRaw = undefined;
    } catch {
      unsavedRaw = next ? JSON.stringify(next) : null;
    }
    listeners.forEach((listener) => listener());
  }, []);
  return { dates, setDates };
}
