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

function reply(addresses: string[], status = 200, retryAfter?: number, provider?: "addressconnect") {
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

  const data = JSON.parse(raw + decoder.decode()) as { results?: Array<ProviderResult | null>; postcode?: unknown };
  const expectedPostcode = normalizeDeliveryPostcode(postcode);
  if (!Array.isArray(data?.results)) {
    if (provider === "addressconnect") throw new Error("Missing postcode lookup results");
    return [];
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

export async function GET(request: Request) {
  const osKey = process.env.DBC_OS_PLACES_API_KEY?.trim();
  const addressConnectKey = process.env.DBC_ADDRESSCONNECT_API_KEY?.trim();
  const key = osKey || addressConnectKey;
  if (!key) return reply([], 503);

  const rawPostcode = new URL(request.url).searchParams.get("postcode") ?? "";
  const postcode = rawPostcode.length <= 12 ? formatDeliveryPostcode(rawPostcode) : "";
  if (!postcode) return reply([], 400);

  const limit = await rateLimit(request, "delivery-addresses", 5, 60_000, { failOpen: false });
  if (!limit.allowed) return reply([], 429, limit.retryAfterSec);

  const provider: Provider = osKey ? "os" : "addressconnect";
  const url = provider === "os"
    ? new URL("https://api.os.uk/search/places/v1/postcode")
    : new URL(`https://api.addressconnect.co.uk/v1/postcode/${encodeURIComponent(normalizeDeliveryPostcode(postcode))}`);
  url.search = new URLSearchParams(provider === "os"
    ? { postcode, dataset: "DPA", maxresults: String(MAX_RESULTS) }
    : { limit: String(MAX_RESULTS) }).toString();
  try {
    const headers = new Headers({ Accept: "application/json" });
    headers.set(provider === "os" ? "key" : "X-API-Key", key);
    const response = await fetch(url, {
      headers,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(3500)]),
    });
    if (response.status === 404) return reply([]);
    if (!response.ok) return reply([], 503);
    const addresses = await addressResults(response, postcode, provider);
    return reply(addresses, 200, undefined, provider === "addressconnect" ? provider : undefined);
  } catch {
    return reply([], 503);
  }
}
