import { v } from "convex/values";

export const RENTER_PUSH_NOTICES = [
  "chat_message", "team_reply", "gaffer_reply", "support_reply", "verification_progress", "verification_approved",
  "verification_review", "verification_action", "verification_declined", "rental_action",
  "rental_update", "delivery_quote", "delivery_payment", "extension_options", "extension_payment", "kit_change",
  "delivery_confirmed", "delivery_quote_declined", "kit_change_unavailable",
  "rental_request_approved", "rental_request_declined", "rental_request_closed",
  "rental_cancelled",
  "pickup_time_updated", "return_time_updated",
  "rental_dates_updated",
  "booking_confirmed", "rental_on_hire",
  "return_statement_ready",
  "extension_confirmed",
  "equipment_quote_ready", "equipment_payment_ready",
  "equipment_added",
  "kit_change_confirmed",
  "refund_processing", "refund_confirmed", "refund_needs_review",
  "security_refund_confirmed", "security_refund_failed",
  "rental_price", "credit_offer", "payment_link", "gear_recommendation", "checkout_kit",
  "review_invitation", "pickup_reminder", "return_reminder", "rental_checkin",
] as const;

export type RenterPushNotice = typeof RENTER_PUSH_NOTICES[number];
export const renterPushNoticeValidator = v.union(...RENTER_PUSH_NOTICES.map(notice => v.literal(notice)));
