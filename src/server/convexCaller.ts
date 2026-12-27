import { AsyncLocalStorage } from "node:async_hooks";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionReference, FunctionReturnType, OptionalRestArgs } from "convex/server";

/** The part of ConvexHttpClient the site routes use. */
export interface ConvexCaller {
  query<Q extends FunctionReference<"query">>(query: Q, ...args: OptionalRestArgs<Q>): Promise<FunctionReturnType<Q>>;
  mutation<M extends FunctionReference<"mutation">>(mutation: M, ...args: OptionalRestArgs<M>): Promise<FunctionReturnType<M>>;
  action<A extends FunctionReference<"action">>(action: A, ...args: OptionalRestArgs<A>): Promise<FunctionReturnType<A>>;
}

const inProcess = new AsyncLocalStorage<ConvexCaller>();

/**
 * Production /api requests already run inside a Convex Node action (siteHttpNode).
 * There, route handlers call Convex functions through the action context instead of
 * a second public HTTPS round trip back into the same deployment.
 */
export function withInProcessConvex<T>(caller: ConvexCaller, run: () => Promise<T>): Promise<T> {
  return inProcess.run(caller, run);
}

/** In-process caller inside Convex; a ConvexHttpClient on Vercel and in next dev. */
export function convexClient(url: string): ConvexCaller {
  return inProcess.getStore() ?? new ConvexHttpClient(url);
}
