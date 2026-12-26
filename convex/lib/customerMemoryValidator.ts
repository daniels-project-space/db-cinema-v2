import { v } from "convex/values";

/** Every Gaffer channel that may read or write shared customer memory. */
export const customerMemoryChannel = v.union(
  v.literal("website_chat"), v.literal("rental_chat"), v.literal("email"),
  v.literal("voice_web"), v.literal("voice_phone"), v.literal("kit_assembly"), v.literal("admin"),
);

export const customerProfileFields = {
  accountId: v.optional(v.id("accounts")),
  email: v.optional(v.string()),
  preferredMounts: v.array(v.string()),
  preferredGear: v.array(v.string()),
  pastGear: v.array(v.string()),
  shootTypes: v.array(v.string()),
  crewStyle: v.optional(v.string()),
  fulfilmentPreference: v.optional(v.union(v.literal("pickup"), v.literal("delivery"))),
  pickupTimePreference: v.optional(v.string()),
  rentalCount: v.number(),
  vip: v.boolean(),
  supportNotes: v.array(v.object({ at: v.number(), channel: customerMemoryChannel, note: v.string() })),
  channels: v.array(customerMemoryChannel),
  updatedAt: v.number(),
};
