export function mailAttachmentContentType(filename: string, declared?: string): string | undefined {
  const contentType = declared?.trim();
  if (contentType) return contentType;
  return /\.pdf$/i.test(filename.trim()) ? "application/pdf" : undefined;
}
