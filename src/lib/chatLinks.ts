import { BUSINESS_CONTACT_EMAIL, LEGACY_BUSINESS_CONTACT_EMAIL } from "../../shared/businessEmail";

const FIRST_PARTY_ORIGIN = "https://dbcinemarentals.com";
const STRIPE_CHECKOUT_SESSION_PATH = /^\/c\/pay\/cs_(?:live|test)_[A-Za-z0-9_-]+$/;

function firstPartyActionLabel(pathname: string): string {
  if (pathname === "/contact") return "Open contact form";
  if (pathname === "/gear") return "Browse equipment";
  if (/^\/gear\/[^/]+$/.test(pathname)) return "View equipment";
  if (pathname === "/cart") return "View your basket";
  if (/^\/cart\/quote\/[^/]+$/.test(pathname)) return "View your quoted basket";
  if (pathname === "/checkout") return "Continue checkout";
  if (pathname === "/account") return "Open your account";
  if (/^\/account\/verification\/[^/]+$/.test(pathname)) return "Continue verification";
  if (pathname === "/legal/delivery-disclaimer") return "Read delivery terms";
  return "Open DB Cinema link";
}

export function removeRedundantBusinessEmailLines(text: string, businessEmail: string): string {
  const supplied = businessEmail.trim().toLowerCase();
  const expected = supplied === LEGACY_BUSINESS_CONTACT_EMAIL ? BUSINESS_CONTACT_EMAIL : supplied;
  const hasEmailAction = [...text.matchAll(/mailto:[^\s<>()\]]+/gi)].some(([value]) => {
    const url = approvedChatLink(value);
    return url?.protocol === "mailto:" && decodeURIComponent(url.pathname).trim().toLowerCase() === expected;
  });
  if (!hasEmailAction) return text;
  return text.split("\n").filter((line) => {
    const address = line.trim().replace(/^(?:contact(?:\s+email)?|email)\s*:\s*/i, "").replace(/[.,]$/, "").trim().toLowerCase();
    return address !== expected && !(expected === BUSINESS_CONTACT_EMAIL && address === LEGACY_BUSINESS_CONTACT_EMAIL);
  }).join("\n");
}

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

export function resolveRentalChatLink(
  rawUrl: string,
  suppliedLabel?: string,
  options: { allowAdminNavigation?: boolean } = {},
) {
  const address = rawUrl.trim().toLowerCase();
  const isBusinessEmail = address === BUSINESS_CONTACT_EMAIL || address === LEGACY_BUSINESS_CONTACT_EMAIL;
  const url = isBusinessEmail ? new URL(`mailto:${BUSINESS_CONTACT_EMAIL}`) : approvedChatLink(rawUrl);
  if (!url) return null;

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const pathname = url.pathname.replace(/\/$/, "");
  const isFirstParty = hostname === "dbcinemarentals.com";
  const isEmail = url.protocol === "mailto:";
  if (isFirstParty && url.hostname.endsWith(".")) url.hostname = url.hostname.slice(0, -1);
  let accessPath = pathname;
  if (isFirstParty) {
    try {
      for (let pass = 0; pass < 5 && /%[\da-f]{2}/i.test(accessPath); pass += 1) {
        accessPath = decodeURIComponent(accessPath);
      }
      if (/%[\da-f]{2}/i.test(accessPath) || /[\u0000-\u001f\u007f]/.test(accessPath)) return null;
      const segments: string[] = [];
      for (const segment of accessPath.split(/[?#]/, 1)[0].replace(/\\/g, "/").split("/")) {
        if (segment === "..") segments.pop();
        else if (segment && segment !== ".") segments.push(segment);
      }
      accessPath = `/${segments.join("/")}`;
    } catch {
      return null;
    }
  }
  if (isFirstParty && /^\/api(?:\/|$)/i.test(accessPath)) return null;
  if (isFirstParty && /^\/admin(?:\/|$)/i.test(accessPath) && !options.allowAdminNavigation) return null;

  const label = suppliedLabel?.trim().slice(0, 72) || (isEmail
    ? "Email the team"
    : isFirstParty
      ? firstPartyActionLabel(pathname)
      : hostname === "checkout.stripe.com"
        ? "Open secure payment"
        : hostname === "verify.didit.me" || hostname === "verification.didit.me"
          ? "Continue verification"
          : hostname === "maps.google.com" || pathname.startsWith("/maps")
            ? "Open map"
            : "Open DB Cinema link");
  const openInNewTab = !isEmail && !isFirstParty;

  return {
    href: url.toString(),
    label,
    kind: isEmail ? "email" as const : "action" as const,
    ariaLabel: isEmail || !openInNewTab ? label : `${label} (opens in a new tab)`,
    subject: isEmail ? url.searchParams.get("subject") ?? undefined : undefined,
    openInNewTab,
  };
}

export function approvedStripeCheckoutUrl(value: unknown): string | null {
  const url = approvedChatLink(value);
  if (!url || url.protocol !== "https:" || url.hostname.toLowerCase().replace(/\.$/, "") !== "checkout.stripe.com" || !STRIPE_CHECKOUT_SESSION_PATH.test(url.pathname)) return null;
  return url.toString();
}

export function stripeCheckoutDeadline(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 8640000000000000
    ? Math.floor(value / 1000) * 1000
    : null;
}

export function approvedCheckoutCartPath(value: unknown): string | null {
  return typeof value === "string" && /^\/cart\/quote\/[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

export function approvedGearListingPath(slug: unknown): string | null {
  return typeof slug === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(slug)
    ? `/gear/${encodeURIComponent(slug)}`
    : null;
}
