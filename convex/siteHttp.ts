"use node";

import { httpAction } from "./_generated/server";

// Loaded on request so Convex http.ts can be imported by route-registration
// tests without bundling the Next.js handlers.
export const siteRequest = httpAction(async (_ctx, request) => {
  const { dispatchSiteRequest } = await import("../src/server/siteDispatch");
  return dispatchSiteRequest(request);
});
