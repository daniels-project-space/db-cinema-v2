import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { rateLimit } from "@/lib/ratelimit";
import { deliveryAddressMatchesPostcode, formatDeliveryPostcode, normalizeDeliveryPostcode } from "../../../../shared/deliveryPostcode";

const MAX_RESULTS = 100;
const MAX_PROVIDER_BYTES = 512 * 1024;
type Provider = "os" | "addressconnect";
type ProviderResult = {
  DPA?: { ADDRESS?: unknown; POSTCODE?: unknown };
  label?: unknown;
  postcode?: unknown;
  building_number?: unknown;
  building_name?: unknown;
  sub_building_name?: unknown;
};

function reply(addresses: string[], status = 200, retryAfter?: number, provider?: "addressconnect" | "openstreetmap") {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (retryAfter) headers.set("Retry-After", String(retryAfter));
  return Response.json({ addresses, provider }, { status, headers });
}

async function addressResults(response: Response, postcode: string, provider: Provider) {
  if (!response.body) throw new Error("Missing address provider response body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > MAX_PROVIDER_BYTES) throw new Error("Address provider response too large");
      raw += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  const data = JSON.parse(raw + decoder.decode()) as { results?: Array<ProviderResult | null>; postcode?: unknown; header?: {totalresults?: unknown} };
  const expectedPostcode = normalizeDeliveryPostcode(postcode);
  if (!Array.isArray(data?.results)) {
    if (provider === "os" && data?.results === undefined && data?.header?.totalresults === 0) return [];
    throw new Error("Missing postcode lookup results");
  }
  if (provider === "addressconnect" && (
    typeof data.postcode !== "string" || normalizeDeliveryPostcode(data.postcode) !== expectedPostcode
  )) throw new Error("Address provider returned a different postcode");

  const addresses = new Set<string>();
  for (const result of data.results.slice(0, MAX_RESULTS)) {
    const label = provider === "os" ? result?.DPA?.ADDRESS : result?.label;
    const recordPostcode = provider === "os" ? result?.DPA?.POSTCODE : result?.postcode;
    if (typeof label !== "string" || typeof recordPostcode !== "string" || normalizeDeliveryPostcode(recordPostcode) !== expectedPostcode) continue;
    const address = label.trim();
    if (provider === "addressconnect") {
      const premises = [result?.building_number, result?.building_name, result?.sub_building_name];
      if (!premises.some(part => typeof part === "string" && /[\p{L}\p{N}]/u.test(part))) continue;
      if (/\p{Cc}/u.test(address)) continue;
    }
    if (address.length <= 472 && deliveryAddressMatchesPostcode(address, postcode)) addresses.add(address);
  }
  return [...addresses];
}

async function licensedAddresses(request: Request, postcode: string, provider: Provider, key: string) {
  const url = provider === "os"
    ? new URL("https://api.os.uk/search/places/v1/postcode")
    : new URL(`https://api.addressconnect.co.uk/v1/postcode/${encodeURIComponent(normalizeDeliveryPostcode(postcode))}`);
  url.search = new URLSearchParams(provider === "os"
    ? { postcode, dataset: "DPA", maxresults: String(MAX_RESULTS) }
    : { limit: String(MAX_RESULTS) }).toString();
  const headers = new Headers({ Accept: "application/json" });
  headers.set(provider === "os" ? "key" : "X-API-Key", key);
  const response = await fetch(url, {
    headers,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(3500)]),
  });
  if (response.status === 404) return { addresses: [], notFound: true };
  if (!response.ok) throw new Error("Licensed address lookup unavailable");
  return { addresses: await addressResults(response, postcode, provider), notFound: false };
}

async function openAddresses(postcode: string): Promise<string[]> {
  const compact = normalizeDeliveryPostcode(postcode);
  const outcode = compact.slice(0, -3).toLowerCase();
  try {
    let raw: string;
    if (process.env.DBC_CF_RUNTIME === "1") {
      // Worker static assets are available through the binding, not Node's filesystem.
      const assets = (getCloudflareContext().env as unknown as { ASSETS?: { fetch(request: Request): Promise<Response> } }).ASSETS;
      if (!assets) throw new Error("Address asset binding unavailable");
      const response = await assets.fetch(new Request(`https://assets.internal/data/checkout-addresses/${outcode}.json`));
      if (response.status === 404) return [];
      if (!response.ok) throw new Error("Address asset unavailable");
      raw = await response.text();
    } else {
      raw = await readFile(join(process.cwd(), "public", "data", "checkout-addresses", `${outcode}.json`), "utf8");
    }
    const byPostcode: Record<string, unknown> = JSON.parse(raw);
    const choices = byPostcode[compact];
    if (!Array.isArray(choices)) return [];
    return [...new Set(choices.slice(0, MAX_RESULTS).filter((address): address is string =>
      typeof address === "string" && address.length <= 472 && !/\p{Cc}/u.test(address)
      && deliveryAddressMatchesPostcode(address, postcode),
    ))];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      const origin = process.env.DBC_STATIC_ASSET_ORIGIN?.replace(/\/$/, "");
      if (origin) {
        const response = await fetch(`${origin}/data/checkout-addresses/${outcode}.json`);
        if (response.status === 404) return [];
        if (!response.ok) throw new Error("Address asset unavailable");
        const byPostcode: Record<string, unknown> = await response.json();
        const choices = byPostcode[compact];
        if (!Array.isArray(choices)) return [];
        return [...new Set(choices.slice(0, MAX_RESULTS).filter((address): address is string =>
          typeof address === "string" && address.length <= 472 && !/\p{Cc}/u.test(address)
          && deliveryAddressMatchesPostcode(address, postcode),
        ))];
      }
      return [];
    }
    throw error;
  }
}

export async function GET(request: Request) {
  const rawPostcode = new URL(request.url).searchParams.get("postcode") ?? "";
  const postcode = rawPostcode.length <= 12 ? formatDeliveryPostcode(rawPostcode) : "";
  if (!postcode) return reply([], 400);

  const limit = await rateLimit(request, "delivery-addresses", 5, 60_000, { failOpen: false });
  if (!limit.allowed) return reply([], 429, limit.retryAfterSec);

  const providers: Array<[Provider, string | undefined]> = [
    ["os", process.env.DBC_OS_PLACES_API_KEY?.trim()],
    ["addressconnect", process.env.DBC_ADDRESSCONNECT_API_KEY?.trim()],
  ];
  let upstreamUnavailable = false;
  let addressConnectResponded = false;
  for (const [provider, key] of providers) {
    if (!key || request.signal.aborted) continue;
    try {
      const { addresses, notFound } = await licensedAddresses(request, postcode, provider, key);
      upstreamUnavailable = false;
      addressConnectResponded = !notFound && provider === "addressconnect";
      if (addresses.length) return reply(addresses, 200, undefined, addressConnectResponded ? "addressconnect" : undefined);
      break;
    } catch {
      upstreamUnavailable = true;
    }
  }
  try {
    const addresses = await openAddresses(postcode);
    if (addresses.length) return reply(addresses, 200, undefined, "openstreetmap");
    if (!upstreamUnavailable) return reply([], 200, undefined, addressConnectResponded ? "addressconnect" : undefined);
  } catch {
    // Let renters type their address if the optional bundle cannot be read.
  }
  return reply([], 503);
}
