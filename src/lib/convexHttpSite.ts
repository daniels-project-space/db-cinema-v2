export function convexHttpSiteUrl(): string | undefined {
  const configured = process.env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim();
  const origin = configured || process.env.NEXT_PUBLIC_CONVEX_URL?.replace(".convex.cloud", ".convex.site");
  return origin?.replace(/\/+$/, "");
}
