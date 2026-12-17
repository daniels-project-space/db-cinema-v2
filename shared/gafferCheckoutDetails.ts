import { CHAT_PHONE_IMAGE_SOURCE_LIMIT } from "./chatAttachmentPolicy";

export function gafferCheckoutDetailsHelp(value: string): string | null {
  const text = value.normalize("NFKC").replace(/[’‘]/g, "'").trim();
  if (!text || text.length > 500 || /\b(?:didit|selfie|proof of address|identity document|verification|already paid|(?:bank|card) (?:was |has been )?charged|charged twice|charged me|took (?:my|the) money)\b/i.test(text)) return null;

  const unavailableLine = /\b(?:can(?:not|'t) be included in this booking|unavailable for (?:these|my|our|the selected) dates)\b/i.test(text) ||
    /\b(?:basket|kit|gear|equipment|item|camera|lens|listing)\b.{0,55}\b(?:unavailable|out of stock|not available)\b/i.test(text);
  if (/\bcheck[\s-]?out\b/i.test(text) && unavailableLine &&
      !/\b(?:refund|chargeback|charged|made (?:my|a) payment|payment (?:went through|completed|was taken)|cancel(?:led|lation)?)\b/i.test(text)) {
    return "Open your basket and choose See alternatives beside the unavailable item, if shown. You can choose a replacement or remove only that item and keep the rest of your kit. Checkout will recheck availability for your dates.\n\n[Open basket](/cart)";
  }

  const asksForHelp = /\b(?:how|where|why|which|what|can i|cannot|can't|won't|doesn't|does not|required|rejected|invalid|upload(?:ing)?|error|problem|not working)\b/i.test(text);
  if (!asksForHelp) return null;
  const checkout = /\bcheck[\s-]?out\b/i.test(text);
  const photo = /\b(?:profile (?:photo|picture|image)|(?:my|a) photo)\b/i.test(text);
  const phone = /\b(?:phone|mobile|telephone)\s+(?:number|field)\b/i.test(text);
  if (checkout && photo) {
    const megabytes = CHAT_PHONE_IMAGE_SOURCE_LIMIT / (1024 * 1024);
    return `In checkout, open Details and choose Profile photo. Use a JPG, PNG, WebP or supported phone photo up to ${megabytes} MB. If it won’t open, save a copy as JPG or PNG and try that. Keep your photo in checkout.\n\n[Open checkout](/checkout)`;
  }
  if (checkout && phone) {
    return "In checkout, open Details and enter a reachable phone number with 7–15 digits. You can include a leading + and spaces. Leave out any extension.\n\n[Open checkout](/checkout)";
  }
  return null;
}
