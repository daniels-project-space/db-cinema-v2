"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatDeliveryPostcode } from "../../../shared/deliveryPostcode";

const ADDRESS_LOOKUP_DELAY_MS = 450;

type LookupState =
  | { status: "idle" | "loading" | "empty" | "unavailable" }
  | { status: "ready"; addresses: string[]; provider: "os-places" | "addressconnect" | "openstreetmap" };

export function DeliveryAddressLookup({ postcode, value, onSelect }: { postcode: string; value: string; onSelect: (address: string) => void }) {
  const formattedPostcode = formatDeliveryPostcode(postcode);
  return formattedPostcode
    ? <PostcodeAddresses key={formattedPostcode} postcode={formattedPostcode} value={value} onSelect={onSelect} />
    : null;
}

function PostcodeAddresses({ postcode, value, onSelect }: { postcode: string; value: string; onSelect: (address: string) => void }) {
  const [lookup, setLookup] = useState<LookupState>({ status: "idle" });
  const activeRequest = useRef<AbortController | null>(null);
  const started = useRef(false);

  const findAddress = useCallback(async () => {
    if (activeRequest.current) return;
    started.current = true;
    const request = new AbortController();
    activeRequest.current = request;
    setLookup({ status: "loading" });
    try {
      const response = await fetch(`/api/checkout-delivery-addresses?postcode=${encodeURIComponent(postcode)}`, { signal: request.signal });
      if (!response.ok) throw new Error("Address lookup unavailable");
      const data = await response.json() as { addresses?: unknown; provider?: unknown };
      const provider = data.provider === "addressconnect" || data.provider === "openstreetmap"
        ? data.provider
        : "os-places";
      const addresses = Array.isArray(data.addresses) ? data.addresses.filter((address): address is string => typeof address === "string") : [];
      if (!request.signal.aborted) setLookup(addresses.length ? { status: "ready", addresses, provider } : { status: "empty" });
    } catch {
      if (!request.signal.aborted) setLookup({ status: "unavailable" });
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }, [postcode]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!started.current) void findAddress();
    }, ADDRESS_LOOKUP_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [findAddress]);

  if (lookup.status === "ready") {
    return (
      <div className="space-y-1.5">
        <label htmlFor="co-delivery-address-choice" className="block text-xs font-medium text-white/75">Choose an address for {postcode}</label>
        <select id="co-delivery-address-choice" aria-describedby="co-delivery-address-manual" value={lookup.addresses.includes(value) ? value : ""} onChange={(event) => { if (event.target.value) onSelect(event.target.value); }} className="input w-full min-w-0">
          <option value="">Select an address</option>
          {lookup.addresses.map((address) => <option key={address} value={address}>{address}</option>)}
        </select>
        <p id="co-delivery-address-manual" className="text-[11px] leading-relaxed text-white/65">
          {lookup.provider === "openstreetmap" ? "Suggestions cover mapped addresses only. " : null}
          If your address is missing, enter it below.
        </p>
        {lookup.provider === "addressconnect" ? (
          <p className="text-[11px] leading-relaxed text-white/65">Address suggestions by <a className="underline underline-offset-2" href="https://addressconnect.co.uk/">AddressConnect</a>.</p>
        ) : lookup.provider === "openstreetmap" ? (
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-relaxed text-white/65">
            <a className="underline underline-offset-2" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
            <a className="underline underline-offset-2" href="/data/checkout-addresses/README.txt" target="_blank" rel="noopener noreferrer">Address data and licence</a>
          </p>
        ) : (
          <p className="text-[11px] leading-relaxed text-white/65">Contains OS data © Crown copyright and database right {new Date().getFullYear()}. Contains Royal Mail data © Royal Mail copyright and database right {new Date().getFullYear()}.</p>
        )}
      </div>
    );
  }

  const message = lookup.status === "empty" ? "No matching addresses found. Enter yours below."
    : lookup.status === "unavailable" ? "Address lookup is unavailable. Enter your address below."
    : undefined;
  return (
    <div className="space-y-1.5">
      {message && <p role="status" className="text-xs leading-relaxed text-white/70">{message}</p>}
      <button type="button" disabled={lookup.status === "loading"} aria-busy={lookup.status === "loading"} onClick={() => void findAddress()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e9bd91]/25 bg-[#e9bd91]/10 px-3 text-xs font-medium text-[#edc7a1] transition hover:bg-[#e9bd91]/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#edc7a1] disabled:opacity-70">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/></svg>
        {lookup.status === "loading" ? "Finding addresses…" : message ? "Retry address lookup" : `Find addresses for ${postcode}`}
      </button>
    </div>
  );
}
