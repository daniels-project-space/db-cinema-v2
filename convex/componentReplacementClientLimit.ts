import { internalMutation } from "./_generated/server";
import { bump } from "./rateLimit";
import { v } from "convex/values";

export const check = internalMutation({
  args: { ownerDigest: v.string() },
  handler: async (ctx, { ownerDigest }) => {
    if (!/^[a-f0-9]{64}$/.test(ownerDigest)) throw Error("Invalid quote request.");
    const global = await bump(ctx, "component-replacement:global", 300, 60_000);
    const owner = await bump(ctx, `component-replacement:${ownerDigest}`, 12, 60_000);
    return global.allowed && owner.allowed;
  },
});
