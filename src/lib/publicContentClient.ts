import "server-only";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionReference, FunctionReturnType, OptionalRestArgs } from "convex/server";

const PUBLIC_CONTENT_TIMEOUT_MS = 2500;

/** Optional storefront content must not keep the page waiting for the backend. */
export async function publicContentQuery<Query extends FunctionReference<"query">>(
  query: Query,
  ...args: OptionalRestArgs<Query>
): Promise<FunctionReturnType<Query>> {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) throw new Error("Public content backend is unavailable");
  const controller = new AbortController();
  const client = new ConvexHttpClient(url, {
    fetch: (input, init) => fetch(input, {
      ...init,
      signal: controller.signal,
      ...(process.env.NEXT_PHASE === "phase-production-build" ? { cache: "force-cache" } : {}),
    }),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Public content request timed out"));
      controller.abort();
    }, PUBLIC_CONTENT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([client.query(query, ...args), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
