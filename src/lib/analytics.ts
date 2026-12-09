/** Google Analytics 4 loads only after analytics consent. */

export const GA_MEASUREMENT_FALLBACK = "G-VX7TEF8207";
export const GA_CONSENT_KEY = "dbc_ga_consent";
export const GA_CAMPAIGN_KEY = "dbc_ga_campaign";
export const GA_DEBUG_KEY = "dbc_ga_debug";
export const GA_PURCHASE_PREFIX = "dbc_ga_purchase:";
export const ANALYTICS_CONSENT_EVENT = "dbc:analytics-consent";

const CAMPAIGN_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"] as const;

export type ConsentChoice = "granted" | "denied";
export type ContactLinkType = "email" | "phone" | "whatsapp" | "social";
export type LeadFormName = "quote" | "enquiry" | "request";

export type GaItem = {
  item_id: string;
  item_name: string;
  price: number;
  quantity: number;
  rental_days?: number;
};

export type PurchaseInput = {
  transactionId: string;
  /** Stripe Checkout session id. Purchase is sent at most once per this id. */
  dedupeId: string;
  value: number;
  items: GaItem[];
  currency?: string;
};

type Campaign = Partial<Record<(typeof CAMPAIGN_KEYS)[number], string>>;
type NormalizedItem = {
  item_id: string;
  item_name: string;
  price: number;
  quantity: number;
  rental_days?: number;
};

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}

function measurementId() {
  const raw = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || "";
  return /^G-[A-Z0-9]+$/.test(raw) ? raw : GA_MEASUREMENT_FALLBACK;
}

export const GA_MEASUREMENT_ID = measurementId();
const GA_DISABLED = `ga-disable-${GA_MEASUREMENT_ID}` as const;
const AD_CONSENT = { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" } as const;
let deniedWithoutStorage = false;

export function isAdminPath(path: string) {
  return path === "/admin" || path.startsWith("/admin/");
}

function privateAnalyticsPage(path: string) {
  if (path === "/account/verification" || path.startsWith("/account/verification/")) return { path: "/account/verification", title: "Verification" };
  if (path === "/account" || path.startsWith("/account/")) return { path: "/account", title: "My account" };
  if (path === "/checkout/success") return { path, title: "Checkout result" };
  if (path === "/checkout" || path.startsWith("/checkout/")) return { path: "/checkout", title: "Checkout" };
  if (path === "/verify" || path.startsWith("/verify/")) return { path: "/verify", title: "Verification" };
  if (path === "/cart/quote" || path.startsWith("/cart/quote/")) return { path: "/cart/quote", title: "Shared quote" };
  if (path === "/kit" || path.startsWith("/kit/")) return { path: "/kit", title: "Shared kit" };
  return null;
}

function pageContext(path = window.location.pathname) {
  const origin = window.location.origin;
  const location = new URL(path || "/", origin);
  const currentPath = location.origin === origin ? location.pathname : "/";
  const privatePage = privateAnalyticsPage(currentPath);
  const pagePath = privatePage?.path ?? currentPath;
  let referrer = "";
  try {
    if (document.referrer) {
      const source = new URL(document.referrer);
      if (source.protocol === "https:" || source.protocol === "http:") {
        if (source.origin !== origin) referrer = source.origin;
        else if (!isAdminPath(source.pathname)) referrer = origin + (privateAnalyticsPage(source.pathname)?.path ?? source.pathname);
      }
    }
  } catch { /* Missing or malformed referrer. */ }
  return {
    page_path: pagePath,
    page_location: origin + pagePath,
    page_title: privatePage?.title ?? document.title,
    page_referrer: referrer,
  };
}

/** A declined visit never loads gtag. A previously loaded tag is disabled on withdrawal. */
export function ensureGoogleAnalytics() {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const allowed = readConsent() === "granted" && !isAdminPath(window.location.pathname || "");
  const previouslyDisabled = window[GA_DISABLED];
  window[GA_DISABLED] = !allowed;
  if (typeof window.gtag === "function") {
    if (previouslyDisabled !== !allowed) window.gtag("consent", "update", { ...AD_CONSENT, analytics_storage: allowed ? "granted" : "denied" });
    return;
  }
  if (!allowed) return;
  rememberAttribution();
  window.dataLayer ??= [];
  window.gtag = function () { window.dataLayer!.push(arguments); };
  window.gtag("consent", "default", { ...AD_CONSENT, analytics_storage: "denied" });
  window.gtag("consent", "update", { ...AD_CONSENT, analytics_storage: "granted" });
  window.gtag("js", new Date());
  window.gtag("config", GA_MEASUREMENT_ID, {
    ...pageContext(),
    ...campaignParams(),
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ...(gaDebugEnabled() ? { debug_mode: true } : {}),
  });
  const script = document.createElement("script");
  script.async = true;
  script.referrerPolicy = "no-referrer";
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`;
  document.head.appendChild(script);
}

export function readConsent(): ConsentChoice | null {
  if (typeof window === "undefined") return null;
  if (deniedWithoutStorage) return "denied";
  try {
    const value = window.localStorage.getItem(GA_CONSENT_KEY);
    return value === "granted" || value === "denied" ? value : null;
  } catch {
    return null;
  }
}

export function applyConsent(choice: ConsentChoice) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GA_CONSENT_KEY, choice);
    deniedWithoutStorage = false;
  } catch {
    if (choice === "denied") deniedWithoutStorage = true;
  }
  if (choice === "denied") {
    try {
      window.sessionStorage.removeItem(GA_CAMPAIGN_KEY);
      window.sessionStorage.removeItem(GA_DEBUG_KEY);
    } catch { /* Optional data may already be unavailable. */ }
  }
  ensureGoogleAnalytics();
  if (typeof CustomEvent === "function" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(ANALYTICS_CONSENT_EVENT, { detail: choice }));
  }
}

export function gaDebugEnabled() {
  if (process.env.NEXT_PUBLIC_GA_DEBUG === "true") return true;
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("debug_mode") === "1") return true;
    return window.sessionStorage.getItem(GA_DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}

function analyticsCampaignValue(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z0-9 ._~+%-]{1,120}$/i.test(value) ? value : undefined;
}

function rememberAttribution() {
  if (typeof window === "undefined") return;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("debug_mode") === "1") window.sessionStorage.setItem(GA_DEBUG_KEY, "1");
    const campaign = readCampaign();
    let changed = false;
    for (const key of CAMPAIGN_KEYS) {
      const value = analyticsCampaignValue(params.get(key));
      if (value) {
        campaign[key] = value;
        changed = true;
      }
    }
    if (changed) window.sessionStorage.setItem(GA_CAMPAIGN_KEY, JSON.stringify(campaign));
  } catch {
    /* Attribution is best-effort when storage is blocked. */
  }
}

function readCampaign(): Campaign {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.sessionStorage.getItem(GA_CAMPAIGN_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const campaign: Campaign = {};
    for (const key of CAMPAIGN_KEYS) {
      const value = analyticsCampaignValue((parsed as Record<string, unknown>)[key]);
      if (value) campaign[key] = value;
    }
    return campaign;
  } catch {
    return {};
  }
}

function campaignParams(): Record<string, string> {
  const campaign = readCampaign();
  return {
    ...(campaign.utm_source ? { campaign_source: campaign.utm_source } : {}),
    ...(campaign.utm_medium ? { campaign_medium: campaign.utm_medium } : {}),
    ...(campaign.utm_campaign ? { campaign_name: campaign.utm_campaign } : {}),
    ...(campaign.utm_term ? { campaign_term: campaign.utm_term } : {}),
    ...(campaign.utm_content ? { campaign_content: campaign.utm_content } : {}),
    ...(campaign.gclid ? { gclid: campaign.gclid } : {}),
  };
}

function canTrack() {
  if (typeof window === "undefined" || typeof window.gtag !== "function") return false;
  if (isAdminPath(window.location.pathname || "")) return false;
  return readConsent() === "granted" && window[GA_DISABLED] !== true;
}

function money(value: number) {
  if (!Number.isFinite(value)) return null;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function currencyCode(value?: string) {
  const code = (value || "GBP").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "GBP";
}

function normalizeItem(item: GaItem): NormalizedItem | null {
  const price = money(item.price);
  if (!item.item_id || !item.item_name || price === null || !Number.isFinite(item.quantity) || item.quantity <= 0) return null;
  const normalized: NormalizedItem = {
    item_id: String(item.item_id),
    item_name: String(item.item_name),
    price,
    quantity: item.quantity,
  };
  if (item.rental_days != null && Number.isFinite(item.rental_days) && item.rental_days > 0) normalized.rental_days = item.rental_days;
  return normalized;
}

function send(event: string, params: Record<string, unknown>, path?: string) {
  if (!canTrack()) return false;
  rememberAttribution();
  window.gtag!("event", event, {
    ...campaignParams(),
    ...params,
    ...pageContext(path),
    ...(gaDebugEnabled() ? { debug_mode: true } : {}),
  });
  return true;
}

export function trackPageView(path: string) {
  if (!path || isAdminPath(path)) return false;
  return send("page_view", {}, path);
}

export function trackAddToCart(item: GaItem) {
  const normalized = normalizeItem(item);
  if (!normalized) return false;
  return send("add_to_cart", {
    currency: "GBP",
    value: money(normalized.price * normalized.quantity),
    items: [normalized],
  });
}

export function trackBeginCheckout(input: { value: number; items: GaItem[] }) {
  const items = input.items.map(normalizeItem).filter((item): item is NormalizedItem => !!item);
  const value = money(input.value);
  if (!items.length || value === null) return false;
  return send("begin_checkout", { currency: "GBP", value, items });
}

const sentPurchases = new Set<string>();

function claimPurchase(dedupeId: string) {
  if (!dedupeId || sentPurchases.has(dedupeId)) return false;
  const key = GA_PURCHASE_PREFIX + dedupeId;
  try {
    if (window.sessionStorage.getItem(key) === "1" || window.localStorage.getItem(key) === "1") {
      sentPurchases.add(dedupeId);
      return false;
    }
  } catch {
    /* Storage can be blocked; the in-memory set still stops a strict-mode double fire. */
  }
  sentPurchases.add(dedupeId);
  try {
    window.sessionStorage.setItem(key, "1");
    window.localStorage.setItem(key, "1");
  } catch {
    /* The memory guard still covers this page load. */
  }
  return true;
}

export function trackPurchase(input: PurchaseInput) {
  const value = money(input.value);
  if (!input.transactionId || /^cs_/i.test(input.transactionId) || !input.dedupeId || value === null || !canTrack()) return false;
  if (!claimPurchase(input.dedupeId)) return false;
  const items = input.items.map(normalizeItem).filter((item): item is NormalizedItem => !!item);
  return send("purchase", {
    transaction_id: input.transactionId,
    currency: currencyCode(input.currency),
    value,
    items,
  });
}

export function trackGenerateLead(input: {
  form_name: LeadFormName;
  form_id: string;
  item_id?: string;
  item_name?: string;
  price?: number;
  quantity?: number;
  rental_days?: number;
}) {
  const item = input.item_id && input.item_name && input.price != null
    ? normalizeItem({
      item_id: input.item_id,
      item_name: input.item_name,
      price: input.price,
      quantity: input.quantity ?? 1,
      rental_days: input.rental_days,
    })
    : null;
  return send("generate_lead", {
    currency: "GBP",
    form_name: input.form_name,
    form_id: input.form_id,
    ...(item ? { items: [item] } : {}),
  });
}

const SOCIAL_HOSTS = new Set([
  "instagram.com",
  "facebook.com",
  "fb.com",
  "m.facebook.com",
  "x.com",
  "twitter.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "linkedin.com",
]);

export function contactLinkFromHref(href: string): { link_type: ContactLinkType } | null {
  const link_url = href.trim();
  if (!link_url) return null;
  const lower = link_url.toLowerCase();
  if (lower.startsWith("mailto:")) return { link_type: "email" };
  if (lower.startsWith("tel:")) return { link_type: "phone" };
  let url: URL;
  try {
    url = new URL(link_url, "https://dbcinemarentals.com");
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "wa.me" || host === "api.whatsapp.com" || host.endsWith(".whatsapp.com")) return { link_type: "whatsapp" };
  if (SOCIAL_HOSTS.has(host)) return { link_type: "social" };
  return null;
}

export function trackContactClick(link: { link_type: ContactLinkType }) {
  return send("contact_click", { link_type: link.link_type });
}
