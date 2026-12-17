export type CheckoutPhotoStage = { photo: File; email: string; attempt: string; capability: string; expiresAt: number };

const CHECKOUT_PHOTO_STAGE_FALLBACK_LIFETIME_MS = 23 * 60 * 60 * 1000;
const CHECKOUT_PHOTO_STAGE_SAFETY_MS = 5_000;

/** Older deployed upload handlers return only a capability. Reuse it for at most 23 hours,
 * leaving a safety margin before the server-side 24-hour stage expires. */
export function checkoutPhotoStageExpiry(value: unknown, receivedAt = Date.now()): number {
  if (value === undefined || value === null) return receivedAt + CHECKOUT_PHOTO_STAGE_FALLBACK_LIFETIME_MS;
  return typeof value === "number" && Number.isSafeInteger(value) && value > receivedAt + CHECKOUT_PHOTO_STAGE_SAFETY_MS ? value : receivedAt;
}

export function canReuseCheckoutPhotoStage(stage: CheckoutPhotoStage | null, photo: File, email: string, attempt: string, now = Date.now()): stage is CheckoutPhotoStage {
  return !!stage && stage.photo === photo && stage.email === email && stage.attempt === attempt && Number.isSafeInteger(stage.expiresAt) && stage.expiresAt > now + CHECKOUT_PHOTO_STAGE_SAFETY_MS;
}
