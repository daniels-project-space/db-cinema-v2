import { rateLimit } from "@/lib/ratelimit";
import { deliveryAddressMatchesPostcode, formatDeliveryPostcode, normalizeDeliveryPostcode } from "../../../../shared/deliveryPostcode";

const MAX_RESULTS = 100;
const MAX_PROVIDER_BYTES = 512 * 1024;

function reply(addresses: string[], status = 200, retryAfter?: number) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (retryAfter) headers.set("Retry-After", String(retryAfter));
  return Response.json({ addresses }, { status, headers });
}

async function addressResults(response: Response, postcode: string) {
  if (!response.body) throw new Error("Missing OS Places response body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > MAX_PROVIDER_BYTES) throw new Error("OS Places response too large");
      raw += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  const data = JSON.parse(raw + decoder.decode()) as { results?: Array<{ DPA?: { ADDRESS?: unknown; POSTCODE?: unknown } }> };
  if (!Array.isArray(data?.results)) return [];

  const expectedPostcode = normalizeDeliveryPostcode(postcode);
  const addresses = new Set<string>();
  for (const result of data.results.slice(0, MAX_RESULTS)) {
    const entry = result?.DPA;
    if (typeof entry?.ADDRESS !== "string" || typeof entry.POSTCODE !== "string" || normalizeDeliveryPostcode(entry.POSTCODE) !== expectedPostcode) continue;
    const address = entry.ADDRESS.trim();
    if (address.length <= 472 && deliveryAddressMatchesPostcode(address, postcode)) addresses.add(address);
  }
  return [...addresses];
}

export async function GET(request: Request) {
  const key = process.env.DBC_OS_PLACES_API_KEY?.trim();
  if (!key) return reply([], 503);

  const rawPostcode = new URL(request.url).searchParams.get("postcode") ?? "";
  const postcode = rawPostcode.length <= 12 ? formatDeliveryPostcode(rawPostcode) : "";
  if (!postcode) return reply([], 400);

  const limit = await rateLimit(request, "delivery-addresses", 5, 60_000, { failOpen: false });
  if (!limit.allowed) return reply([], 429, limit.retryAfterSec);

  const url = new URL("https://api.os.uk/search/places/v1/postcode");
  url.search = new URLSearchParams({ postcode, dataset: "DPA", maxresults: String(MAX_RESULTS) }).toString();
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", key },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(3500)]),
    });
    if (response.status === 404) return reply([]);
    if (!response.ok) return reply([], 503);
    return reply(await addressResults(response, postcode));
  } catch {
    return reply([], 503);
  }
}
