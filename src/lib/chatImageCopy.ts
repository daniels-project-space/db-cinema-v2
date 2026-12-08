import { CHAT_ATTACHMENT_LIMIT, isConvertiblePhoneImage } from "../../shared/chatAttachmentPolicy";

export async function createCleanChatImage(file: File, label = "cleaned", maxBytes = CHAT_ATTACHMENT_LIMIT): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) && !isConvertiblePhoneImage(file.type, file.name)) throw new Error("Choose a JPG, PNG, WebP or supported phone photo.");
  let bitmap: ImageBitmap | undefined, objectUrl: string | undefined, canvas: HTMLCanvasElement | undefined;
  try {
    let image: CanvasImageSource, width: number, height: number;
    if (typeof createImageBitmap === "function") {
      try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch {}
    }
    if (bitmap) {
      image = bitmap; width = bitmap.width; height = bitmap.height;
    } else {
      objectUrl = URL.createObjectURL(file);
      const element = new Image();
      await new Promise<void>((resolve, reject) => { element.onload = () => resolve(); element.onerror = () => reject(new Error("This image could not be opened.")); element.src = objectUrl!; });
      image = element; width = element.naturalWidth; height = element.naturalHeight;
    }
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 100_000_000) throw new Error("This image is too large to prepare safely.");
    const maxSide = label === "profile" ? 1600 : 4096;
    const scale = Math.min(1, maxSide / width, maxSide / height, Math.sqrt(12_000_000 / (width * height)));
    canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.floor(width * scale)); canvas.height = Math.max(1, Math.floor(height * scale));
    const context = canvas.getContext("2d"); if (!context) throw new Error("This browser cannot prepare a cleaned image.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let blob = await new Promise<Blob | null>(resolve => canvas!.toBlob(resolve, "image/png"));
    if ((!blob || !blob.size || blob.size > maxBytes) && (label === "profile" || isConvertiblePhoneImage(file.type, file.name) || file.type === "image/jpeg")) {
      blob = await new Promise<Blob | null>(resolve => canvas!.toBlob(resolve, "image/jpeg", 0.88));
    }
    if (!blob || !blob.size || blob.size > maxBytes || !["image/png", "image/jpeg"].includes(blob.type)) throw new Error("The cleaned image is too large to send. Choose a smaller image.");
    const base = file.name.replace(/\.[^.]*$/, "").slice(0, 100) || "image";
    return new File([blob], `${base}-${label}.${blob.type === "image/jpeg" ? "jpg" : "png"}`, { type: blob.type });
  } finally {
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    bitmap?.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
