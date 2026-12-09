"use client";

import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { convexToJson } from "convex/values";

/** Optional read failures stay local to the feature that consumes them. */
export function useOptionalConvexQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
) {
  const queryName = getFunctionName(query);
  const serializedArgs = args === "skip" ? null : JSON.stringify(convexToJson(args));
  const queries = useMemo(
    (): RequestForQueries => {
      if (args === "skip") return {};
      return { current: { query, args } };
    },
    // Convex API references and caller arguments can be recreated on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryName, serializedArgs],
  );
  const result = useQueries(queries).current as
    FunctionReturnType<Query> | Error | undefined;
  return result instanceof Error ? { data: undefined, failed: true } : { data: result, failed: false };
}
