/** Google Analytics 4 for the public site.
 * Consent Mode defaults are denied in the bootstrap script before gtag.js loads.
 * Event helpers no-op when gtag is missing or analytics consent is not granted.
 */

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
  }
}

function measurementId() {
  const raw = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || "";
  return /^G-[A-Z0-9]+$/.test(raw) ? raw : GA_MEASUREMENT_FALLBACK;
}

export const GA_MEASUREMENT_ID = measurementId();

export function isAdminPath(path: string) {
  return path === "/admin" || path.startsWith("/admin/");
}

export function gaBootstrapScript() {
  const id = JSON.stringify(GA_MEASUREMENT_ID);
  const debugBuild = process.env.NEXT_PUBLIC_GA_DEBUG === "true" ? "true" : "false";
  return `(function(){try{var path=location.pathname||"";if(path==="/admin"||path.indexOf("/admin/")===0)return;window.dataLayer=window.dataLayer||[];if(typeof window.gtag!=="function"){window.gtag=function(){window.dataLayer.push(arguments);};}window.gtag("consent","default",{ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied",analytics_storage:"denied",wait_for_update:500});var choice=null;try{choice=localStorage.getItem(${JSON.stringify(GA_CONSENT_KEY)});}catch(e){}if(choice==="granted"||choice==="denied"){var state=choice==="granted"?"granted":"denied";window.gtag("consent","update",{ad_storage:state,ad_user_data:state,ad_personalization:state,analytics_storage:state});}var params=new URLSearchParams(location.search);var debug=${debugBuild}||params.get("debug_mode")==="1";try{if(params.get("debug_mode")==="1")sessionStorage.setItem(${JSON.stringify(GA_DEBUG_KEY)},"1");if(!debug&&sessionStorage.getItem(${JSON.stringify(GA_DEBUG_KEY)})==="1")debug=true;}catch(e){}var campaign={};try{var saved=sessionStorage.getItem(${JSON.stringify(GA_CAMPAIGN_KEY)});if(saved)campaign=JSON.parse(saved)||{};}catch(e){}["utm_source","utm_medium","utm_campaign","utm_term","utm_content","gclid"].forEach(function(key){var value=params.get(key);if(value)campaign[key]=value;});try{if(Object.keys(campaign).length)sessionStorage.setItem(${JSON.stringify(GA_CAMPAIGN_KEY)},JSON.stringify(campaign));}catch(e){}var config={send_page_view:false};if(debug)config.debug_mode=true;if(campaign.utm_source)config.campaign_source=campaign.utm_source;if(campaign.utm_medium)config.campaign_medium=campaign.utm_medium;if(campaign.utm_campaign)config.campaign_name=campaign.utm_campaign;if(campaign.utm_term)config.campaign_term=campaign.utm_term;if(campaign.utm_content)config.campaign_content=campaign.utm_content;window.gtag("js",new Date());window.gtag("config",${id},config);var script=document.createElement("script");script.async=true;script.src="https://www.googletagmanager.com/gtag/js?id="+encodeURIComponent(${id});document.head.appendChild(script);}catch(e){}})();`;
}

/** Load the tag after a client transition away from /admin, where the bootstrap returns early. */
export function ensureGoogleAnalytics() {
  if (typeof window === "undefined" || typeof window.gtag === "function") return;
  if (isAdminPath(window.location.pathname || "")) return;
  const script = document.createElement("script");
  script.text = gaBootstrapScript();
  document.head.appendChild(script);
}

export function readConsent(): ConsentChoice | null {
  if (typeof window === "undefined") return null;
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
  } catch {
    /* A blocked storage API still lets this page update Consent Mode. */
  }
  const state = choice === "granted" ? "granted" : "denied";
  window.gtag?.("consent", "update", {
    ad_storage: state,
    ad_user_data: state,
    ad_personalization: state,
    analytics_storage: state,
  });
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

function rememberAttribution() {
  if (typeof window === "undefined") return;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("debug_mode") === "1") window.sessionStorage.setItem(GA_DEBUG_KEY, "1");
    const campaign = readCampaign();
    let changed = false;
    for (const key of CAMPAIGN_KEYS) {
      const value = params.get(key);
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
    const parsed = JSON.parse(raw) as Campaign;
    return parsed && typeof parsed === "object" ? parsed : {};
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
  return readConsent() === "granted";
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

function send(event: string, params: Record<string, unknown>) {
  rememberAttribution();
  if (!canTrack()) return false;
  window.gtag!("event", event, {
    ...campaignParams(),
    ...params,
    ...(gaDebugEnabled() ? { debug_mode: true } : {}),
  });
  return true;
}

export function trackPageView(path: string) {
  rememberAttribution();
  if (!path || isAdminPath(path) || !canTrack()) return false;
  const search = window.location.search || "";
  return send("page_view", {
    page_path: path,
    page_location: `${window.location.origin}${path}${search}`,
    page_title: typeof document === "undefined" ? undefined : document.title,
  });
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
  rememberAttribution();
  const value = money(input.value);
  if (!input.transactionId || !input.dedupeId || value === null || !canTrack()) return false;
  if (!claimPurchase(input.dedupeId)) return false;
  const items = input.items.map(normalizeItem).filter((item): item is NormalizedItem => !!item);
  window.gtag!("event", "purchase", {
    ...campaignParams(),
    transaction_id: input.transactionId,
    currency: currencyCode(input.currency),
    value,
    items,
    ...(gaDebugEnabled() ? { debug_mode: true } : {}),
  });
  return true;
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

export function contactLinkFromHref(href: string): { link_type: ContactLinkType; link_url: string } | null {
  const link_url = href.trim();
  if (!link_url) return null;
  const lower = link_url.toLowerCase();
  if (lower.startsWith("mailto:")) return { link_type: "email", link_url };
  if (lower.startsWith("tel:")) return { link_type: "phone", link_url };
  let url: URL;
  try {
    url = new URL(link_url, "https://dbcinemarentals.com");
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "wa.me" || host === "api.whatsapp.com" || host.endsWith(".whatsapp.com")) return { link_type: "whatsapp", link_url };
  if (SOCIAL_HOSTS.has(host)) return { link_type: "social", link_url };
  return null;
}

export function trackContactClick(link: { link_type: ContactLinkType; link_url: string }) {
  return send("contact_click", { link_type: link.link_type, link_url: link.link_url });
}
