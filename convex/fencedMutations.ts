import { customCtx, customMutation } from "convex-helpers/server/customFunctions";
import { internalMutation as baseInternalMutation, mutation as baseMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { wrapStockReleaseDatabase } from "./lib/stockReleaseWriteFence";

const fence = customCtx(async (ctx: MutationCtx) => ({ db: wrapStockReleaseDatabase(ctx.db) }));
export const mutation = customMutation(baseMutation, fence);
export const internalMutation = customMutation(baseInternalMutation, fence);
