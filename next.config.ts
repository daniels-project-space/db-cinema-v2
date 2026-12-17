import type { NextConfig } from "next";

// Content-Security-Policy: deliberately ALLOW-by-https (not a strict nonce policy) so Stripe,
// Convex (ws+https), fonts and images keep working, while still enforcing the high-value,
// non-breaking protections — no framing (clickjacking), no plugins/objects, locked base-uri,
// and auto-upgrade of any http subresource to https. frame-ancestors backs up X-Frame-Options.
const csp = [
  "default-src 'self' https: data: blob:",
  "script-src 'self' https: 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' https: 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "font-src 'self' https: data:",
  "connect-src 'self' https: wss:",
  // The on-demand photo decoder runs locally in a Blob worker.
  "worker-src 'self' blob:",
  // Authenticated document previews use temporary same-browser Blob URLs.
  "frame-src 'self' blob: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https:",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" }, // clickjacking
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Gaffer uses our microphone; the validated Didit iframe needs its camera
  // and microphone for selfie verification. Other third-party frames stay denied.
  { key: "Permissions-Policy", value: 'camera=(self "https://verify.didit.me"), microphone=(self "https://verify.didit.me"), geolocation=(), browsing-topics=()' },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Content-Security-Policy", value: csp },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" }, // isolate, but keep Stripe/OAuth popups working
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
];

const privateResponseHeaders = [{ key: "Referrer-Policy", value: "no-referrer" }];

const nextConfig: NextConfig = {
  poweredByHeader: false, // hide "X-Powered-By: Next.js"
  productionBrowserSourceMaps: false, // don't ship source maps to the browser
  // Enable only after the exact-commit GitHub check is required for production.
  typescript: {
    ignoreBuildErrors:
      process.env.VERCEL === "1" &&
      process.env.VERCEL_ENV === "production" &&
      process.env.VERCEL_GIT_PROVIDER === "github" &&
      /^[0-9a-f]{40}$/.test(process.env.VERCEL_GIT_COMMIT_SHA ?? "") &&
      process.env.DBC_EXTERNAL_TYPECHECK === "1",
  },
  // react-pdf (invoice route) ships its own fonts/wasm — keep it external so Next doesn't bundle it
  serverExternalPackages: ["@react-pdf/renderer"],
  outputFileTracingIncludes: {
    "/api/checkout-delivery-addresses": ["./public/data/checkout-addresses/*.json"],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/api/checkout-recovery/guest", headers: privateResponseHeaders },
      { source: "/api/admin/session-attestation", headers: privateResponseHeaders },
      { source: "/api/credits/statement", headers: privateResponseHeaders },
    ];
  },
  async redirects() {
    return [
      {
        source: "/how-it-works%5C",
        destination: "/how-it-works",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
