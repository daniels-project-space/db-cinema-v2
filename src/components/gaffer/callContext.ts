/**
 * What Gaffer should assume the caller wants, based on where they opened the call.
 *
 * Someone hitting "Ask Gaffer" from a gimbal guide wants their hands held through
 * a setup; someone on the FAQ probably has a problem; someone on a gear page is
 * shopping. Without this Gaffer opens every call the same way and burns the first
 * thirty seconds working out which of those it is.
 *
 * Delivered as a contextual update at connect rather than a dynamic variable, so
 * it works against the live agent with no dashboard configuration: dynamic
 * variables only do anything if the agent prompt already interpolates them.
 */

export type CallBrief = {
  intent: string;
  /**
   * Which job this call is: helping someone use kit they already have, or
   * selling them kit they don't.
   *
   * Guides and the FAQ are support; everything else defaults to sales, which is
   * how the home page and the catalogue already behave. Kept separate from
   * `intent` because it selects the *agent* — support calls can be routed to a
   * differently-configured ElevenLabs agent, which is the only way to give them
   * a genuinely different opening and instructions without permission to
   * override the sales agent's own.
   */
  mode: "support" | "sales";
  brief: string;
  /**
   * The literal first thing Gaffer says.
   *
   * This is why every call used to open identically no matter which page it was
   * started from: the agent speaks its configured first_message the instant the
   * socket connects, which is *before* a contextual update can land. Sending the
   * context alone therefore never changed the greeting — only what came after.
   * This is passed as overrides.agent.firstMessage so the opening line itself is
   * about the page they're on.
   */
  opening: string;
};

const title = (slug: string) =>
  slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * FOLLOW_UP, MODEL_VERBATIM, SPOKEN_PACE and TOOL_HONESTY used to live here and
 * get re-sent, verbatim, as part of the contextual update on literally every
 * single call regardless of page — 2000+ characters of identical text the
 * model had to process before it could respond to anything, on every connect.
 * They don't vary by page, so they're not page *context* — they're baked into
 * the agent's own base prompt.prompt instead (see the "SPEAK BEFORE YOU LOOK",
 * "HONESTY", "PASS MODEL NUMBERS EXACTLY AS HEARD" and "CAPTURING THE CALL"
 * sections there) and sent once, not on every call.
 */

/**
 * How to actually run a sale on the phone. Spelled out because the tools now
 * enforce it — dated additions check availability, undated selections stay
 * proposed until the renter supplies dates, and go_to_checkout refuses a bad
 * dated line.
 */
const SELL_CLOSE =
  "Delivery and collection are transport only. DB Cinema does not set up, assemble, install, rig or operate equipment at the renter's location; apply this to follow-up questions about setting it up. Account and software setup are separate. " +
  "At the cart or checkout stage, use check_basket and explain unavailable items clearly. Offer the actual same-date replacements returned by that tool, and mention Show more replacements if the first two do not suit them. switch_unavailable is a two-step review: its first call only returns the exact current listing and price and never changes the basket. Say that exact listing and price, then ask a clear yes/no question. Only after the caller's next clear yes, call switch_unavailable again with those same exact item names; it rechecks the basket and price before applying. If the caller declines, changes topic, interrupts, or the quote changed, leave the original basket alone and ask them to review a fresh offer. Never claim a marketing-only item is rentable. " +
  "If they want the discussed basket or proposed kit by email, use email_checkout_cart after confirming their email and permission. Undated items are not priced or availability-checked; the private link collects dates before it checks either. To create an account, ask for name, phone and email and their agreement, then use setup_account. The customer must enter the emailed one-time code privately and immediately choose a password. Never ask for their code or password. For a forgotten password use reset_password or point to Forgot password on sign-in. " +
  "Use browse_for or find_gear to put real options on screen. Check stock only with both hire dates; if dates are missing ask for the complete range, and never invent dates or same-day rental. When they pick one, add_to_basket highlights it on screen and adds it only after the selected dates are checked; if no dates were given it may go into a proposed kit with no price or availability claim. Do " +
  "this as soon as each item is confirmed, not batched at the end; a call that gets interrupted should " +
  "still leave whatever was already agreed sitting in the basket. " +
  "If it's booked out you'll be handed alternatives — offer those rather than dead-ending. " +
  "Quote the gear hire daily rate and rental total only. Do not include or volunteer refundable deposits, security payments, card holds or delivery charges in rental quote totals. If asked directly about deposit or security policy, explain it separately from the hire price. " +
  "Once something real is in the basket, call suggest_addons only if they asked for a recommendation " +
  "or described a clear shoot need that one extra would help. It returns a genuine, live-checked match " +
  "for the selected gear. Offer at most one optional item, explain its fit and price it separately. Never " +
  "suggest extras for a camera-only/no-extras request, add one without agreement, push after a no, or " +
  "call it on an empty basket or a basket that already has that type of gear. " +
  "To close: review_basket first, so they see the full breakdown — availability and compatibility are " +
  "both checked at that moment, and only there, so adding stays quick — and only once they confirm " +
  "again, go_to_checkout. Two confirmations, never one.";

export function pageBrief(pathname: string, topic?: string): CallBrief {
  const path = (pathname || "/").replace(/\/+$/, "") || "/";
  const seg = path.split("/").filter(Boolean);
  const named = topic ? ` They opened it from: "${topic}".` : "";

  // the two intents that mean "they already have the kit and need a hand"
  const SUPPORT_INTENTS = new Set(["setup-help", "troubleshoot"]);

  const wrap = (intent: string, brief: string, opening: string): CallBrief => ({
    intent,
    mode: SUPPORT_INTENTS.has(intent) ? "support" : "sales",
    opening,
    brief:
      "CURRENT RENTAL UI: signed-in customers have account-bound rental chats, basket contents, extension requests and payment/refund status. In chat, customers can ask for the team, or use the team-help button when Gaffer offers it. Return chat to Gaffer resumes assistance and keeps history. Rental changes, replacements and refunds require review and confirmation; do not claim you performed them. DB10OFF is 10% off the first order per account and cannot stack with other discounts. Use authenticated tools for account facts; never infer identity from a spoken email. " +
      `[Context — not spoken by the caller] ` +
      (SUPPORT_INTENTS.has(intent)
        ? `THIS IS A SUPPORT CALL, not a sales call. They already have kit, or are about to use ` +
          `it, and something needs explaining or fixing. Do not pitch, upsell or steer them to the ` +
          `catalogue unless they ask to rent something. Your job is to get them working. `
        : `This is a sales call. `) +
      `They started this call from ${path} on the Db Cinema Rentals website.${named} ${brief} ` +
      `Don't read this context aloud, and don't re-introduce yourself — you've already opened the call.`,
  });

  // a specific guide → they are mid-task and want to be walked through it
  if (seg[0] === "guides" && seg[1]) {
    return wrap(
      "setup-help",
      `They are reading the "${title(seg[1])}" guide, so assume hands-on setup help — rigging, ` +
        `balancing, mounting, menu settings. Walk them through it one step at a time and wait for ` +
        `them to confirm each step before moving on. Don't try to sell them anything unless they ask.`,
      `Gaffer here — you're on the ${topic ?? title(seg[1])} guide. Want me to talk you through it, ` +
        `or is there one bit that's not behaving?`,
    );
  }
  if (seg[0] === "guides") {
    return wrap(
      "setup-help",
      "They are browsing the setup guides, so assume they want practical help using kit they " +
        "already have out. Find out which piece, then talk them through it step by step.",
      "Gaffer here. Which bit of kit are you setting up? I'll walk you through it.",
    );
  }

  if (seg[0] === "faq") {
    return wrap(
      "troubleshoot",
      "They are on the FAQ, so assume something is wrong or unclear — a fault with the kit, a " +
        "damage or deposit question, a late return, delivery or collection. Diagnose before you " +
        "advise, give a direct answer, and if it needs a human say so and take their details. " +
        "If it turns out to be a how-do-I question about using the kit rather than a policy one, " +
        "take them to the guides with navigate_to and walk them through it there.",
      "Gaffer here. What's the problem — something not working, or a question about deposits, " +
        "dates or returns?",
    );
  }

  if (seg[0] === "contact") {
    return wrap(
      "enquiry",
      "They were on the contact page about to write a message, so they have a specific question " +
        "and would rather not type it. Find out what it is. If it turns into a booking or needs " +
        "following up, capture their name and how to reach them before the call ends.",
      "Gaffer here — saves you typing it out. What did you want to ask?",
    );
  }

  // shopping surfaces → sell, and actually close
  if (seg[0] === "gear" && seg[1]) {
    return wrap(
      "sell",
      `They are looking at the "${title(seg[1])}" listing. Help them decide whether it's right for ` +
        `their shoot, and suggest what pairs with it. ${SELL_CLOSE}`,
      `Gaffer here — that's the ${topic ?? title(seg[1])}. Want me to check if it's free for your dates?`,
    );
  }
  if (seg[0] === "gear") {
    return wrap(
      "sell",
      `They are browsing the catalogue. Find out what they're shooting and build them a kit. ${SELL_CLOSE}`,
      "Gaffer here. What are you shooting, and when? I'll pull up what's free.",
    );
  }
  if (seg[0] === "cart" || seg[0] === "checkout") {
    return wrap(
      "close",
      "They already have kit in the basket, so this is the last hurdle — expect a question about " +
        "dates, deposit, delivery or something they're unsure about. Run check_basket early: if a " +
        "line has gone unavailable, say so plainly and offer either a swap (suggest_alternatives) " +
        "or remove_unavailable, rather than letting them hit a blocked checkout. Once it's clean, " +
        "go_to_checkout.",
      "Gaffer here. Anything you want checking before you book — dates, deposit, delivery?",
    );
  }

  if (seg[0] === "membership" || seg[0] === "join") {
    return wrap(
      "membership",
      "They are looking at membership. Explain what the tiers actually save them for the kind of " +
        "work they do, and sign them up if it's a fit.",
      "Gaffer here. Tell me how often you shoot and I'll tell you if membership actually pays off.",
    );
  }
  if (seg[0] === "how-it-works" || seg[0] === "about") {
    return wrap(
      "enquiry",
      "They are new and working out how renting here works. Keep it plain — dates, deposit, " +
        "collection or delivery — then steer them toward the kit they need.",
      "Gaffer here. First time renting with us? Ask me anything — dates, deposits, collection.",
    );
  }

  return wrap(
    "general",
    "They are on the home page, so you don't know yet what they want. Ask, then either help them " +
      "find kit or answer the question.",
    "Gaffer here. What are you after — kit for a shoot, or a hand with something?",
  );
}

/**
 * Caller signing off.
 *
 * Substring matching is not good enough here — "that's all I need to know about
 * the deposit, but what about Friday?" contains "that's all" and is the opposite
 * of a sign-off. Getting this wrong hangs up on a paying customer mid-sentence,
 * so a sign-off has to be the *whole* utterance: strip the filler off both ends
 * and what's left must be a closing phrase and nothing more.
 *
 * "thanks" on its own is deliberately not a sign-off. People say it constantly
 * mid-call.
 */
// "no" is filler in "no, that's everything" but load-bearing in "no more
// questions" — don't eat it there.
const LEAD = /^(ok(ay)?|alright|right|yeah|yep|yes|no(?!\s+more)|nope|erm|um|uh|well|cool|great|perfect|brilliant|lovely|nice|super|thanks|thx|thankyou|thank you)\b\s*/;
const TAIL =
  /\s*\b(thanks|thx|thankyou|thank you|thanks a lot|cheers|mate|then|so much|very much|bye bye|bye|goodbye|see you|see ya|take care|have a (good|great|nice) (one|day|evening|weekend))\b\s*$/;
const FAREWELL = /\b(bye|goodbye|see you|see ya|take care|have a (good|great|nice) (one|day|evening|weekend))\b/;

/** What's left after the filler comes off, matched whole. */
const CORE =
  /^(thats (all|it|everything|us)( i (need|wanted))?|that is (all|it|everything)|thatll be all|that will be all|nothing else|no more questions|im (all )?(good|done|sorted|set)|i am (all )?(good|done|sorted|set)|were (all )?done|we are (all )?done|all (done|good|set)|thats me|you can (hang up|end the call)|end (the )?call|nothing more|no thats all)$/;

export function isSignOff(message: string): boolean {
  // normalise away punctuation and apostrophes: "That's all, thanks!" -> "thats all thanks"
  let s = String(message ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!s) return false;
  // anything this long is a real sentence, not someone hanging up
  if (s.split(" ").length > 8) return false;

  const hadFarewell = FAREWELL.test(s);

  // peel filler off both ends until it stops shrinking
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(LEAD, "").replace(TAIL, "").trim();
  }

  if (CORE.test(s)) return true;
  // nothing left but pleasantries — only a sign-off if one of them was a farewell
  return s === "" && hadFarewell;
}
