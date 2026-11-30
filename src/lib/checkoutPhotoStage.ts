export type CheckoutPhotoStage = { photo: File; email: string; attempt: string; capability: string };

export function canReuseCheckoutPhotoStage(stage: CheckoutPhotoStage | null, photo: File, email: string, attempt: string): stage is CheckoutPhotoStage {
  return !!stage && stage.photo === photo && stage.email === email && stage.attempt === attempt;
}
