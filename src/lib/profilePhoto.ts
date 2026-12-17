import { CHAT_PHONE_IMAGE_SOURCE_LIMIT, isConvertiblePhoneImage } from "../../shared/chatAttachmentPolicy";
import { createCleanChatImage } from "@/lib/chatImageCopy";

const uploadLimit = 5 * 1024 * 1024;
const supportedTypes = ["image/jpeg", "image/png", "image/webp"];

export const profilePhotoFileHint = "Choose a JPG, PNG, WebP or supported phone photo up to 25 MB.";
export const profilePhotoConversionError = "This browser could not prepare that photo. Try saving it as a JPG or PNG first.";

export function profilePhotoPreparation(file: File): "original" | "convert" | null {
  if (!file.size || file.size > CHAT_PHONE_IMAGE_SOURCE_LIMIT) return null;
  if (isConvertiblePhoneImage(file.type, file.name)) return "convert";
  if (!supportedTypes.includes(file.type)) return null;
  return file.size > uploadLimit ? "convert" : "original";
}

export async function convertProfilePhoto(file: File): Promise<File> {
  try {
    return await createCleanChatImage(file, "profile", uploadLimit);
  } catch (error) {
    if (!/\bheic\b|\bheif\b/i.test(file.type) && !/\.(?:heic|heif)$/i.test(file.name)) throw error;
  }

  // Safari can decode many iPhone photos natively. Chromium needs the decoder
  // on demand. The source photo stays in the browser in both paths.
  // Keep the LGPL decoder independently replaceable and out of the app bundle.
  const decoderUrl = new URL("/vendor/heic-to/1.6.7/decoder.mjs", window.location.origin).href;
  const { heicTo } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ decoderUrl) as typeof import("heic-to/csp");
  const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.88 });
  const image = new File([blob], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: blob.type });
  return createCleanChatImage(image, "profile", uploadLimit);
}
