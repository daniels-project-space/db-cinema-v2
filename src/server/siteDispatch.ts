import { POST as plannerPost } from "../app/api/internal/gaffer-rental-planner/route";
import { GET as invoiceGet, POST as invoicePost } from "../app/api/invoice/[id]/route";
import { GET as swmlGet, POST as swmlPost } from "../app/api/swml/inbound/route";
import { POST as voiceLeadPost } from "../app/api/voice/lead/route";
import { GET as voiceGet, POST as voicePost } from "../app/api/voice/route";
import { POST as gafferCallsPost } from "../app/api/admin/gaffer-calls/route";
import { GET as gmailCallbackGet } from "../app/api/admin/gmail/callback/route";
import { POST as gmailConnectPost } from "../app/api/admin/gmail/connect/route";
import { POST as gmailReadinessPost } from "../app/api/admin/gmail/readiness/route";
import { POST as searchConsolePost } from "../app/api/admin/search-console/route";
import { POST as sessionAttestationPost } from "../app/api/admin/session-attestation/route";
import { POST as assemblePost } from "../app/api/assemble/route";
import { POST as basketPost } from "../app/api/basket-v2/route";
import { GET as bookingIcsGet } from "../app/api/booking-ics/[id]/route";
import { POST as botPost } from "../app/api/bot/route";
import { GET as deliveryAddressesGet } from "../app/api/checkout-delivery-addresses/route";
import { POST as checkoutRecoveryPost } from "../app/api/checkout-recovery/guest/route";
import { POST as compatPost } from "../app/api/compat/route";
import { POST as creditStatementPost } from "../app/api/credits/statement/route";
import { POST as emailInboundPost } from "../app/api/email/inbound/route";
import { GET as marketingPromoGet, POST as marketingPromoPost, PATCH as marketingPromoPatch } from "../app/api/marketing/promos/route";

export const SITE_ROUTES = [
  { method: "POST", path: "/api/internal/gaffer-rental-planner" },
  { method: "GET", path: "/api/invoice/:id" },
  { method: "POST", path: "/api/invoice/:id" },
  { method: "GET", path: "/api/swml/inbound" },
  { method: "POST", path: "/api/swml/inbound" },
  { method: "POST", path: "/api/voice/lead" },
  { method: "GET", path: "/api/voice" },
  { method: "POST", path: "/api/voice" },
  { method: "POST", path: "/api/admin/gaffer-calls" },
  { method: "GET", path: "/api/admin/gmail/callback" },
  { method: "POST", path: "/api/admin/gmail/connect" },
  { method: "POST", path: "/api/admin/gmail/readiness" },
  { method: "POST", path: "/api/admin/search-console" },
  { method: "POST", path: "/api/admin/session-attestation" },
  { method: "POST", path: "/api/assemble" },
  { method: "POST", path: "/api/basket-v2" },
  { method: "GET", path: "/api/booking-ics/:id" },
  { method: "POST", path: "/api/bot" },
  { method: "GET", path: "/api/checkout-delivery-addresses" },
  { method: "POST", path: "/api/checkout-recovery/guest" },
  { method: "POST", path: "/api/compat" },
  { method: "POST", path: "/api/credits/statement" },
  { method: "POST", path: "/api/email/inbound" },
  { method: "GET", path: "/api/marketing/promos" },
  { method: "POST", path: "/api/marketing/promos" },
  { method: "PATCH", path: "/api/marketing/promos" },
] as const;

function withNextUrl(request: Request) {
  if (!("nextUrl" in request)) Object.defineProperty(request, "nextUrl", { value: new URL(request.url) });
  return request;
}

function params(id: string) {
  return { params: Promise.resolve({ id: decodeURIComponent(id) }) };
}

/** Forwards the original Request, including its unread body, to the ported route handler. */
export async function dispatchSiteRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "") || "/";
  const method = request.method.toUpperCase();
  const next = withNextUrl(request);
  const invoice = path.match(/^\/api\/invoice\/([^/]+)$/);
  if (invoice && method === "GET") return invoiceGet(next as never, params(invoice[1]));
  if (invoice && method === "POST") return invoicePost(next as never, params(invoice[1]));
  const ics = path.match(/^\/api\/booking-ics\/([^/]+)$/);
  if (ics && method === "GET") return bookingIcsGet(next as never, params(ics[1]));
  if (method === "POST" && path === "/api/internal/gaffer-rental-planner") return plannerPost(next);
  if (method === "GET" && path === "/api/swml/inbound") return swmlGet();
  if (method === "POST" && path === "/api/swml/inbound") return swmlPost();
  if (method === "POST" && path === "/api/voice/lead") return voiceLeadPost(next);
  if (method === "GET" && path === "/api/voice") return voiceGet();
  if (method === "POST" && path === "/api/voice") return voicePost(next as never);
  if (method === "POST" && path === "/api/admin/gaffer-calls") return gafferCallsPost(next as never);
  if (method === "GET" && path === "/api/admin/gmail/callback") return gmailCallbackGet(next as never);
  if (method === "POST" && path === "/api/admin/gmail/connect") return gmailConnectPost(next as never);
  if (method === "POST" && path === "/api/admin/gmail/readiness") return gmailReadinessPost(next as never);
  if (method === "POST" && path === "/api/admin/search-console") return searchConsolePost(next as never);
  if (method === "POST" && path === "/api/admin/session-attestation") return sessionAttestationPost(next);
  if (method === "POST" && path === "/api/assemble") return assemblePost(next as never);
  if (method === "POST" && path === "/api/basket-v2") return basketPost(next);
  if (method === "POST" && path === "/api/bot") return botPost(next as never);
  if (method === "GET" && path === "/api/checkout-delivery-addresses") return deliveryAddressesGet(next);
  if (method === "POST" && path === "/api/checkout-recovery/guest") return checkoutRecoveryPost(next);
  if (method === "POST" && path === "/api/compat") return compatPost(next as never);
  if (method === "POST" && path === "/api/credits/statement") return creditStatementPost(next as never);
  if (method === "POST" && path === "/api/email/inbound") return emailInboundPost(next as never);
  if (path === "/api/marketing/promos" && method === "GET") return marketingPromoGet(next as never);
  if (path === "/api/marketing/promos" && method === "POST") return marketingPromoPost(next as never);
  if (path === "/api/marketing/promos" && method === "PATCH") return marketingPromoPatch(next as never);
  return new Response("Not found", { status: 404 });
}
