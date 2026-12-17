import { BUSINESS_CONTACT_EMAIL, LEGACY_BUSINESS_CONTACT_EMAIL } from "./businessEmail";

const FIRST_PARTY_ORIGIN = "https://dbcinemarentals.com";
export const STRIPE_CHECKOUT_SESSION_PATH = /^\/[cg]\/pay\/cs_(?:live|test)_[A-Za-z0-9_-]+$/;

export function approvedChatLink(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) {
      const url = new URL(value, FIRST_PARTY_ORIGIN);
      return url.origin === FIRST_PARTY_ORIGIN ? url : null;
    }

    const url = new URL(value);
    if (url.protocol === "mailto:") {
      if (url.username || url.password || url.hostname || url.port || url.hash) return null;
      let recipient = "";
      try { recipient = decodeURIComponent(url.pathname).trim().toLowerCase(); } catch { return null; }
      if (recipient !== BUSINESS_CONTACT_EMAIL && recipient !== LEGACY_BUSINESS_CONTACT_EMAIL) return null;
      const queryKeys = [...url.searchParams.keys()];
      const subject = url.searchParams.get("subject");
      if (queryKeys.some(key => key !== "subject") || (subject != null && (subject.length > 120 || /[\r\n]/.test(subject)))) return null;
      return recipient === LEGACY_BUSINESS_CONTACT_EMAIL ? new URL(`mailto:${BUSINESS_CONTACT_EMAIL}${url.search}`) : url;
    }
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;

    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    const firstParty = host === "dbcinemarentals.com" || host === "www.dbcinemarentals.com";
    const didit = host === "verify.didit.me" || host === "verification.didit.me";
    const maps = host === "maps.google.com" || host === "www.google.com" && /^\/maps(?:\/|$)/.test(url.pathname);
    if (firstParty || didit || maps) return url;
    if (host === "checkout.stripe.com") return STRIPE_CHECKOUT_SESSION_PATH.test(url.pathname) ? url : null;
    return null;
  } catch {
    return null;
  }
}
