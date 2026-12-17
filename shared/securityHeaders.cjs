// Single source for the response headers in next.config.ts and the
// Cloudflare static asset `_headers` file. Values stay identical.
const csp = [
  "default-src 'self' https: data: blob:",
  "script-src 'self' https: 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' https: 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "font-src 'self' https: data:",
  "connect-src 'self' https: wss:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https:",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: 'camera=(self "https://verify.didit.me"), microphone=(self "https://verify.didit.me"), geolocation=(), browsing-topics=()' },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Content-Security-Policy", value: csp },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
];

const privateResponseHeaders = [{ key: "Referrer-Policy", value: "no-referrer" }];

const privateHeaderPaths = [
  "/api/checkout-recovery/guest",
  "/api/admin/session-attestation",
  "/api/credits/statement",
];

const cloudflareStaticHostingHeader = { key: "X-DBC-Hosting", value: "cloudflare-static" };

module.exports = {
  securityHeaders,
  privateResponseHeaders,
  privateHeaderPaths,
  cloudflareStaticHostingHeader,
};
