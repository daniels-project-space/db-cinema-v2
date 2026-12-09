import { CHECKOUT_ATTEMPT_PREFIX, checkoutStages, isCheckoutAttemptId, isCheckoutStage, isExcludedAnalyticsEvent, type CheckoutStage } from "./analyticsTraffic";
type Event = {type:string;at:number;sessionId?:string;listingId?:string;title?:string;path?:string;qty?:number};
type Episode = { at: number; stage: CheckoutStage; redirected: boolean; recovered?: boolean };
type Attempt = Episode & { opened: boolean };
const INACTIVE_MS = 30 * 60_000;

function summarizeCheckoutEpisodes(episodes: Episode[], now: number) {
  const exits = new Map<string, number>();
  let paymentHandoffs = 0;
  let recoveredPayments = 0;
  let recentBeforePayment = 0;
  for (const episode of episodes) {
    if (episode.redirected) paymentHandoffs++;
    else if (episode.recovered) recoveredPayments++;
    else if (episode.at > now - INACTIVE_MS) recentBeforePayment++;
    else {
      const label = checkoutStages[episode.stage];
      exits.set(label, (exits.get(label) ?? 0) + 1);
    }
  }
  return {
    checkoutSessions: episodes.length,
    paymentHandoffs,
    recoveredPayments,
    recentBeforePayment,
    inactiveBeforePayment: [...exits.values()].reduce((total, count) => total + count, 0),
    exitStages: [...exits],
  };
}

/** Observed pre-payment drop-off, not an invented payment conversion rate. */
export function checkoutDemand(events: Event[], now: number) {
  const sessions = new Map<string, Episode>();
  const episodes: Episode[] = [];
  const attempts = new Map<string, Attempt>();
  const unmet = new Map<string,{listingId:string|null;title:string;requests:number;units:number}>();
  const switches = new Map<string,{listingId:string|null;replacementId:string|null;title:string;count:number;units:number}>();
  // Concurrent stage mutations can receive the same millisecond timestamp.
  const stageOrder = Object.keys(checkoutStages);
  for (const e of events.filter(e=>e.at<=now&&!isExcludedAnalyticsEvent(e)).sort((a,b)=>a.at-b.at || stageOrder.indexOf(a.type)-stageOrder.indexOf(b.type))) {
    if (e.type === "unavailable_request") { const id=e.listingId??e.title??"Unknown equipment", row=unmet.get(id)??{listingId:e.listingId??null,title:e.title??id,requests:0,units:0};row.requests++;row.units+=e.qty??1;unmet.set(id,row); }
    if (e.type === "replacement_selected") { const id=JSON.stringify([e.listingId,e.path]), row=switches.get(id)??{listingId:e.listingId??null,replacementId:e.path??null,title:e.title??"Requested equipment",count:0,units:0};row.count++;row.units+=e.qty??1;switches.set(id,row); }
    if (!e.sessionId || !isCheckoutStage(e.type)) continue;
    if (e.sessionId.startsWith(CHECKOUT_ATTEMPT_PREFIX)) {
      if (!isCheckoutAttemptId(e.sessionId)) continue;
      const current: Attempt = attempts.get(e.sessionId) ?? { at: e.at, opened: false, stage: e.type, redirected: false };
      current.opened ||= e.type === "checkout_opened";
      current.redirected ||= e.type === "payment_redirect";
      current.recovered ||= e.type === "checkout_payment_recovered";
      current.at = e.at;
      // Reloads re-emit opening/readiness. Keep the last meaningful payment stage.
      if (stageOrder.indexOf(e.type) >= stageOrder.indexOf("checkout_start") ||
          stageOrder.indexOf(e.type) > stageOrder.indexOf(current.stage)) current.stage = e.type;
      attempts.set(e.sessionId, current);
      continue;
    }
    let current = sessions.get(e.sessionId);
    if (!current && e.type !== "checkout_opened") continue;
    const finished = current?.redirected || current?.recovered;
    if (!current || (e.type === "checkout_opened" && (finished || e.at - current.at > INACTIVE_MS))) {
      current = { at: e.at, stage: e.type, redirected: false };
      episodes.push(current);
      sessions.set(e.sessionId, current);
    } else if (finished && e.at - current.at > INACTIVE_MS) {
      continue;
    }
    current.at = e.at;
    current.stage = e.type;
    current.redirected ||= e.type === "payment_redirect";
    current.recovered ||= e.type === "checkout_payment_recovered";
  }
  const observed = [...attempts.values()].filter(attempt => attempt.opened);
  return {
    unavailable: [...unmet.values()].sort((a,b)=>b.requests-a.requests).slice(0,25),
    replacements: [...switches.values()].sort((a,b)=>b.count-a.count).slice(0,25),
    ...summarizeCheckoutEpisodes([...episodes, ...observed], now),
    observedAttempts: summarizeCheckoutEpisodes(observed, now),
    legacySessions: summarizeCheckoutEpisodes(episodes, now),
  };
}
