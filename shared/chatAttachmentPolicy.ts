export const CHAT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const CHAT_PHONE_IMAGE_TYPES = ["image/heic", "image/heif", "image/avif"] as const;
export const CHAT_IMAGE_ACCEPT = CHAT_IMAGE_TYPES.join(",");
export const CHAT_PDF_TYPE = "application/pdf";
export const CHAT_PDF_POLICY = "static-pdf-v1";
export const CHAT_ATTACHMENT_TYPES = [...CHAT_IMAGE_TYPES, "text/plain", CHAT_PDF_TYPE] as const;
export const CHAT_ATTACHMENT_ACCEPT = `${CHAT_IMAGE_TYPES.join(",")},text/plain,.jpg,.jpeg,.png,.webp,.txt,${CHAT_PHONE_IMAGE_TYPES.join(",")},.heic,.heif,.avif`;
export const CHAT_ATTACHMENT_PDF_ACCEPT = `${CHAT_ATTACHMENT_ACCEPT},${CHAT_PDF_TYPE},.pdf`;
export const CHAT_ATTACHMENT_LIMIT = 10 * 1024 * 1024;
export const CHAT_PHONE_IMAGE_SOURCE_LIMIT = 25 * 1024 * 1024;
export const CHAT_TEXT_LIMIT = 1 * 1024 * 1024;
export const CHAT_PDF_LIMIT = 5 * 1024 * 1024;
export const CHAT_IMAGE_LIMIT = CHAT_ATTACHMENT_LIMIT;
export const CHAT_IMAGE_HELP = "Choose a JPG, PNG or WebP image up to 10 MB.";
export const CHAT_ATTACHMENT_HELP = "Attach JPG, PNG, WebP images up to 10 MB, or TXT up to 1 MB. HEIC, HEIF and AVIF photos up to 25 MB convert when supported. PDFs are not supported yet.";
export const CHAT_ATTACHMENT_PDF_HELP = "Attach JPG, PNG or WebP up to 10 MB, TXT up to 1 MB, or PDF up to 5 MB. HEIC, HEIF and AVIF photos up to 25 MB convert when supported.";

export function chatAttachmentSizeLimit(contentType: string): number {
  if (contentType === CHAT_PDF_TYPE) return CHAT_PDF_LIMIT;
  return contentType === "text/plain" ? CHAT_TEXT_LIMIT : CHAT_ATTACHMENT_LIMIT;
}

export function isChatImageType(contentType: string): boolean {
  return (CHAT_IMAGE_TYPES as readonly string[]).includes(contentType);
}

export function isChatAttachmentType(contentType: string): boolean {
  return (CHAT_ATTACHMENT_TYPES as readonly string[]).includes(contentType);
}

export function isConvertiblePhoneImage(contentType: string, name: string): boolean {
  const leaf = name.trim().split(/[\\/]/).pop() ?? "";
  const match = /\.([a-z0-9]+)$/i.exec(leaf);
  if (!match) return false;
  const extension = match[1].toLowerCase();
  const expectedType = extension === "heic" ? "image/heic" : extension === "heif" ? "image/heif" : extension === "avif" ? "image/avif" : null;
  if (!expectedType) return false;
  return contentType === expectedType || contentType === "" || contentType === "application/octet-stream";
}

export function isChatAttachmentNameMatched(name: string, contentType: string): boolean {
  const leaf = name.trim().split(/[\\/]/).pop() ?? "";
  const match = /\.([a-z0-9]+)$/i.exec(leaf);
  if (!match) return false;
  const extension = match[1].toLowerCase();
  if (contentType === "image/jpeg") return extension === "jpg" || extension === "jpeg";
  if (contentType === "image/png") return extension === "png";
  if (contentType === "image/webp") return extension === "webp";
  if (contentType === "text/plain") return extension === "txt";
  if (contentType === CHAT_PDF_TYPE) return extension === "pdf";
  return false;
}
