import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Indexable only once NEXT_PUBLIC_SITE_LIVE=true (set at launch).
const LIVE = process.env.NEXT_PUBLIC_SITE_LIVE === "true";

export default function robots(): MetadataRoute.Robots {
  if (!LIVE) return { rules: { userAgent: "*", disallow: ["/", "/cf-shell/"] } };
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/verify", "/kit/", "/cancellation-choice", "/api/", "/cf-shell/"],
      },
      {
        // Standard search crawlers (including Googlebot and Bingbot) use the
        // wildcard group above. Google-Extended is not the Search crawler.
        // These preferences are voluntary; Cloudflare enforces access.
        userAgent: [
          "GPTBot", "OAI-SearchBot", "ChatGPT-User",
          "ClaudeBot", "Claude-SearchBot", "Claude-User",
          "PerplexityBot", "Perplexity-User", "CCBot", "Google-Extended",
          "GoogleOther", "Google-CloudVertexBot", "Applebot-Extended",
          "Bytespider", "Meta-ExternalAgent", "Meta-ExternalFetcher",
        ],
        disallow: "/",
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
