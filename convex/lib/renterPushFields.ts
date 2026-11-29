import { v } from "convex/values";

export const RENTER_PUSH_NOTICES = [
  "chat_message", "support_reply", "verification_progress", "verification_approved",
  "verification_review", "verification_action", "verification_declined", "rental_action",
  "rental_update", "delivery_quote", "extension_options", "extension_payment", "kit_change",
  "rental_price", "credit_offer", "payment_link", "gear_recommendation", "checkout_kit",
  "review_invitation", "pickup_reminder", "return_reminder", "rental_checkin",
] as const;

export type RenterPushNotice = typeof RENTER_PUSH_NOTICES[number];
export const renterPushNoticeValidator = v.union(...RENTER_PUSH_NOTICES.map(notice => v.literal(notice)));
