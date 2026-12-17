import { CHECKOUT_ATTEMPT_PREFIX, checkoutStages, isCheckoutAttemptId, isCheckoutStage, isExcludedAnalyticsEvent, type CheckoutStage } from "./analyticsTraffic";
type Event = {type:string;at:number;sessionId?:string;listingId?:string;title?:string;path?:string;qty?:number};
type Episode = { at: number; stage: CheckoutStage; redirected: boolean; recovered?: boolean; reached: Set<CheckoutStage> };
type Attempt = Episode & { opened: boolean };
export type CheckoutPaymentFriction = {
  affected: number;
  reachedPayment: number;
  recent: number;
  inactive: number;
};
const INACTIVE_MS = 30 * 60_000;
const PROGRESS_STAGES: readonly CheckoutStage[] = ["checkout_opened", "checkout_form_ready", "checkout_start"];
const STAGE_ORDER = Object.keys(checkoutStages);

function advancesCheckoutStage(current: CheckoutStage, next: CheckoutStage) {
  const nextPosition = STAGE_ORDER.indexOf(next);
  // A retry can change the payment outcome, but a reload only repeats earlier steps.
  return nextPosition >= STAGE_ORDER.indexOf("checkout_start") || nextPosition > STAGE_ORDER.indexOf(current);
}

function summarizeCheckoutEpisodes(episodes: Episode[], now: number) {
  const exits = new Map<string, number>();
  let paymentHandoffs = 0;
  let recoveredPayments = 0;
  let recentBeforePayment = 0;
  const stageReach = new Map<CheckoutStage, number>();
  for (const stage of PROGRESS_STAGES) stageReach.set(stage, 0);
  for (const episode of episodes) {
    for (const stage of PROGRESS_STAGES) {
      if (episode.reached.has(stage)) stageReach.set(stage, (stageReach.get(stage) ?? 0) + 1);
    }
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
    stageReach: PROGRESS_STAGES.map(stage => [checkoutStages[stage], stageReach.get(stage) ?? 0] as [string, number]),
  };
}

function summarizePaymentFriction(attempts: Attempt[], now: number): CheckoutPaymentFriction {
  const counts = { affected: 0, reachedPayment: 0, recent: 0, inactive: 0 };
  for (const attempt of attempts) {
    if (!attempt.reached.has("checkout_failure")) continue;
    counts.affected++;
    // Count each checkout once even when the renter retries or event arrival
    // order differs from what they saw in the browser.
    if (attempt.redirected || attempt.recovered) counts.reachedPayment++;
    else if (attempt.at > now - INACTIVE_MS) counts.recent++;
    else counts.inactive++;
  }
  return counts;
}

/** Observed pre-payment drop-off, not an invented payment conversion rate. */
export function checkoutDemand(events: Event[], now: number) {
  const sessions = new Map<string, Episode>();
  const episodes: Episode[] = [];
  const attempts = new Map<string, Attempt>();
  const unmet = new Map<string,{listingId:string|null;title:string;requests:number;units:number}>();
  const switches = new Map<string,{listingId:string|null;replacementId:string|null;title:string;count:number;units:number}>();
  // Concurrent stage mutations can receive the same millisecond timestamp.
  for (const e of events.filter(e=>e.at<=now&&!isExcludedAnalyticsEvent(e)).sort((a,b)=>a.at-b.at || STAGE_ORDER.indexOf(a.type)-STAGE_ORDER.indexOf(b.type))) {
    if (e.type === "unavailable_request") { const id=e.listingId??e.title??"Unknown equipment", row=unmet.get(id)??{listingId:e.listingId??null,title:e.title??id,requests:0,units:0};row.requests++;row.units+=e.qty??1;unmet.set(id,row); }
    if (e.type === "replacement_selected") { const id=JSON.stringify([e.listingId,e.path]), row=switches.get(id)??{listingId:e.listingId??null,replacementId:e.path??null,title:e.title??"Requested equipment",count:0,units:0};row.count++;row.units+=e.qty??1;switches.set(id,row); }
    if (!e.sessionId || !isCheckoutStage(e.type)) continue;
    if (e.sessionId.startsWith(CHECKOUT_ATTEMPT_PREFIX)) {
      if (!isCheckoutAttemptId(e.sessionId)) continue;
      const current: Attempt = attempts.get(e.sessionId) ?? { at: e.at, opened: false, stage: e.type, redirected: false, reached: new Set() };
      current.reached.add(e.type);
      current.opened ||= e.type === "checkout_opened";
      current.redirected ||= e.type === "payment_redirect";
      current.recovered ||= e.type === "checkout_payment_recovered";
      current.at = e.at;
      if (advancesCheckoutStage(current.stage, e.type)) current.stage = e.type;
      attempts.set(e.sessionId, current);
      continue;
    }
    let current = sessions.get(e.sessionId);
    if (!current && e.type !== "checkout_opened") continue;
    const finished = current?.redirected || current?.recovered;
    if (!current || (e.type === "checkout_opened" && (finished || e.at - current.at > INACTIVE_MS))) {
      current = { at: e.at, stage: e.type, redirected: false, reached: new Set([e.type]) };
      episodes.push(current);
      sessions.set(e.sessionId, current);
    } else if (finished && e.at - current.at > INACTIVE_MS) {
      continue;
    }
    current.at = e.at;
    if (advancesCheckoutStage(current.stage, e.type)) current.stage = e.type;
    current.reached.add(e.type);
    current.redirected ||= e.type === "payment_redirect";
    current.recovered ||= e.type === "checkout_payment_recovered";
  }
  const observed = [...attempts.values()].filter(attempt => attempt.opened);
  return {
    unavailable: [...unmet.values()].sort((a,b)=>b.requests-a.requests).slice(0,25),
    replacements: [...switches.values()].sort((a,b)=>b.count-a.count).slice(0,25),
    ...summarizeCheckoutEpisodes([...episodes, ...observed], now),
    observedAttempts: summarizeCheckoutEpisodes(observed, now),
    paymentFriction: summarizePaymentFriction(observed, now),
    legacySessions: summarizeCheckoutEpisodes(episodes, now),
  };
}
