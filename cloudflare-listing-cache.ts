const LISTING_TTL_SECONDS = 8 * 60;

function convexCloudUrl(env: { NEXT_PUBLIC_CONVEX_URL?: string; CONVEX_SITE_URL?: string; NEXT_PUBLIC_CONVEX_SITE_URL?: string }) {
  const cloud = (env.NEXT_PUBLIC_CONVEX_URL || "").trim();
  if (cloud) return cloud.replace(/\/$/, "");
  const site = (env.CONVEX_SITE_URL || env.NEXT_PUBLIC_CONVEX_SITE_URL || "").trim();
  return site.replace(".convex.site", ".convex.cloud").replace(/\/$/, "");
}

export async function serveCachedListing(request: Request, env: {
  NEXT_PUBLIC_CONVEX_URL?: string;
  CONVEX_SITE_URL?: string;
  NEXT_PUBLIC_CONVEX_SITE_URL?: string;
}): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (url.pathname !== "/api/public/listing") return null;
  const slug = (url.searchParams.get("slug") || "").trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 180) {
    return Response.json({ error: "invalid_slug" }, { status: 400 });
  }
  const cache = typeof caches !== "undefined" ? (caches as CacheStorage & { default: Cache }).default : null;
  const cacheKey = new Request(`https://listing-cache.dbcinema.internal/${slug}`, { method: "GET" });
  const cached = cache ? await cache.match(cacheKey) : undefined;
  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set("X-DBC-Listing-Cache", "hit");
    return new Response(request.method === "HEAD" ? null : cached.body, { status: cached.status, headers });
  }
  const origin = convexCloudUrl(env);
  if (!origin || origin.includes("convex.invalid")) {
    return Response.json({ error: "listing_unavailable" }, { status: 503 });
  }
  const upstream = await fetch(`${origin}/api/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "catalog:getListingBySlug", args: { slug }, format: "json" }),
  });
  if (!upstream.ok) return Response.json({ error: "listing_unavailable" }, { status: 502 });
  const payload = await upstream.json() as { status?: string; value?: unknown };
  if (payload.status !== "success") return Response.json({ error: "listing_unavailable" }, { status: 502 });
  const body = JSON.stringify(payload.value ?? null);
  const response = new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": `public, max-age=${LISTING_TTL_SECONDS}`,
      "X-DBC-Listing-Cache": "miss",
    },
  });
  if (cache) await cache.put(cacheKey, response.clone());
  return request.method === "HEAD" ? new Response(null, { status: 200, headers: response.headers }) : response;
}
