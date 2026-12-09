"use client";

import { useQueries } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";

/** Optional read failures stay local to the feature that consumes them. */
export function useOptionalConvexQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
) {
  const result = useQueries(args === "skip" ? {} : { current: { query, args } }).current as
    FunctionReturnType<Query> | Error | undefined;
  return result instanceof Error ? { data: undefined, failed: true } : { data: result, failed: false };
}
