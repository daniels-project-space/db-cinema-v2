export async function runCheckoutAccountSetup<TPhoto>(options: {
  request: () => Promise<{ challenge: string }>;
  photo: TPhoto | null;
  upload: (challenge: string, photo: TPhoto, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  isCurrent: () => boolean;
}): Promise<"sent" | "photo-prepared" | "stale"> {
  const result = await options.request();
  if (options.signal.aborted || !options.isCurrent()) return "stale";
  if (!options.photo) return "sent";
  await options.upload(result.challenge, options.photo, options.signal);
  if (options.signal.aborted || !options.isCurrent()) return "stale";
  return "photo-prepared";
}
