import type { Id } from "@cvx/_generated/dataModel";

/** Upload one file to a Convex upload URL and return its storage id. */
export async function uploadCreatorFile(uploadUrl: string, file: File): Promise<Id<"_storage">> {
  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!response.ok) throw new Error("Upload failed. Please try again.");
  const { storageId } = await response.json();
  if (!storageId) throw new Error("Upload failed. Please try again.");
  return storageId as Id<"_storage">;
}

export const CREATOR_UPLOAD_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,application/pdf";
export const CREATOR_SCREENSHOT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic";
export const CREATOR_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

export function creatorFileProblem(file: File, accept: string): string | null {
  if (!accept.split(",").includes(file.type)) return "Use a JPG, PNG, WEBP or PDF file.";
  if (file.size > CREATOR_UPLOAD_MAX_BYTES) return "That file is over 10 MB. Please upload a smaller one.";
  return null;
}
