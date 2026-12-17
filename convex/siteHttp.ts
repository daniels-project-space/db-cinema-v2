import { httpAction } from "./_generated/server";

// Loaded on request so route-registration tests can import convex/http.ts
// without bundling the Next.js handlers.
export const siteRequest = httpAction(async (_ctx, request) => {
  const { dispatchSiteRequest } = await import("../src/server/siteDispatch");
  return dispatchSiteRequest(request);
});
