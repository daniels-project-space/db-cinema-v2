import { isAnalyticsTextSearch, isExcludedAnalyticsEvent, isSensitiveAnalyticsSearchTerm } from "../../shared/analyticsTraffic";
import { ANALYTICS_CONSENT_EVENT, GA_CONSENT_KEY } from "./analytics";
import { getSessionId } from "./session";

export type FirstPartyEvent = {
  type: string;
  path?: string;
  listingId?: string;
  title?: string;
  qty?: number;
  sessionId?: string;
};

type Track = (event: FirstPartyEvent) => Promise<unknown>;

export function firstPartySessionId(path?: string) {
  const sessionId = getSessionId();
  return sessionId && !isExcludedAnalyticsEvent({ path, sessionId }) ? sessionId : null;
}

/** Gate at dispatch time, including events triggered by delayed user actions. */
export async function trackFirstPartyEvent(track: Track, event: FirstPartyEvent): Promise<boolean> {
  if (isAnalyticsTextSearch(event.type) && isSensitiveAnalyticsSearchTerm(event.path ?? "")) return false;
  const sessionId = firstPartySessionId(event.path);
  if (!sessionId) return false;
  await track({ ...event, sessionId: event.sessionId ?? sessionId });
  return true;
}

export function onAnalyticsConsentChange(listener: () => void) {
  const fromAnotherTab = (event: StorageEvent) => {
    if (event.key === GA_CONSENT_KEY || event.key === null) listener();
  };
  window.addEventListener(ANALYTICS_CONSENT_EVENT, listener);
  window.addEventListener("storage", fromAnotherTab);
  return () => {
    window.removeEventListener(ANALYTICS_CONSENT_EVENT, listener);
    window.removeEventListener("storage", fromAnotherTab);
  };
}
