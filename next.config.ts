import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import type { NextConfig } from "next";

const { securityHeaders, privateResponseHeaders, privateHeaderPaths } = createRequire(import.meta.url)("./shared/securityHeaders.cjs") as {
  securityHeaders: { key: string; value: string }[];
  privateResponseHeaders: { key: string; value: string }[];
  privateHeaderPaths: string[];
};

const { legacyRedirects } = createRequire(import.meta.url)("./shared/legacyRedirects.cjs") as { legacyRedirects: Record<string, string> };

function commitSha() {
  const fromEnv = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA;
  if (fromEnv) return fromEnv;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "local";
  }
}

const nextConfig: NextConfig = {
  // Public Meta Pixel ID (client-side, not a secret). The Cloudflare production build
  // only exports a fixed set of NEXT_PUBLIC_* vars, so default it here; an explicit
  // NEXT_PUBLIC_META_PIXEL_ID in the build env still wins.
  env: {
    NEXT_PUBLIC_META_PIXEL_ID: process.env.NEXT_PUBLIC_META_PIXEL_ID || "3425766754278835",
  },
  poweredByHeader: false, // hide "X-Powered-By: Next.js"
  productionBrowserSourceMaps: false, // don't ship source maps to the browser
  generateBuildId: async () => commitSha(),
  // The Cloudflare static build must not route images through the worker.
  ...(process.env.DBC_CF_STATIC === "1" ? { images: { unoptimized: true } } : {}),
  // react-pdf (invoice route) ships its own fonts/wasm — keep it external so Next doesn't bundle it
  serverExternalPackages: ["@react-pdf/renderer"],
  outputFileTracingIncludes: {
    "/api/checkout-delivery-addresses": ["./public/data/checkout-addresses/*.json"],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      ...privateHeaderPaths.map((source) => ({ source, headers: privateResponseHeaders })),
    ];
  },
  async redirects() {
    return [
      {
        source: "/how-it-works%5C",
        destination: "/how-it-works",
        permanent: true,
      },
      ...Object.entries(legacyRedirects).map(([source, destination]) => ({ source, destination, statusCode: 301 as const })),
    ];
  },
};

export default nextConfig;
