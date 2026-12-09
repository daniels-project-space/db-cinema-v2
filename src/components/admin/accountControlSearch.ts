export type AccountControl = {
  id: string;
  label: string;
  description: string;
  terms: string;
  section: "rentals" | "billing" | "overview" | "membership" | "verification" | "documents" | "safety";
  view?: "history" | "actions" | "payments" | "invoices" | "credits" | "notes" | "restriction";
  rental?: boolean;
  selector?: string;
  focusOnly?: boolean;
};

export const accountControls: AccountControl[] = [
  { id: "refund", label: "Refund rental", description: "Return a rental payment", terms: "return money reimburse reimbursement refund repay pay back specific item equipment gear", section: "rentals", view: "actions", rental: true, selector: "rental-action-refund" },
  { id: "dates", label: "Change rental dates", description: "Reschedule this rental", terms: "reschedule move dates postpone timing change", section: "rentals", view: "actions", rental: true, selector: "rental-action-reschedule" },
  { id: "pickup", label: "Change pickup time", description: "Adjust collection time", terms: "pickup collection handover change reschedule time", section: "rentals", view: "actions", rental: true, selector: "rental-action-pickup-time" },
  { id: "return-time", label: "Change return time", description: "Adjust the return time", terms: "return dropoff drop off time change", section: "rentals", view: "actions", rental: true, selector: "rental-action-return-time" },
  { id: "handover-plan", label: "Pickup & delivery details", description: "See addresses, delivery type and times", terms: "handover plan delivery address postcode dispatch courier pickup collection return location meeting instructions schedule times", section: "rentals", view: "actions", rental: true, selector: "admin-handover-summary", focusOnly: true },
  { id: "add-item", label: "Add equipment", description: "Add an item to this rental", terms: "gear equipment add item extra kit", section: "rentals", view: "actions", rental: true, selector: "rental-action-add-item" },
  { id: "record-pickup", label: "Mark picked up", description: "Open the pickup control", terms: "handover picked up collected collection out start rental equipment item items gear kit", section: "rentals", view: "actions", rental: true, selector: "rental-action-pickup", focusOnly: true },
  { id: "record-return", label: "Mark returned", description: "Open the return form", terms: "return returned check in close finish equipment item items back", section: "rentals", view: "actions", rental: true, selector: "rental-action-return" },
  { id: "cancel", label: "Cancel rental", description: "Open cancellation options", terms: "cancellation cancel terminate booking", section: "rentals", view: "actions", rental: true, selector: "rental-action-cancel" },
  { id: "delivery", label: "Delivery quote", description: "Quote delivery or check an existing quote", terms: "delivery deliver collection courier shipping quote one way round trip", section: "rentals", view: "actions", rental: true, selector: "admin-delivery-panel", focusOnly: true },
  { id: "extension", label: "Extension requests", description: "Review requests to extend this rental", terms: "extend extension prolong longer extra days return request", section: "rentals", view: "actions", rental: true, selector: "rental-extension-panel", focusOnly: true },
  { id: "price-adjustment", label: "Change rental total", description: "Open the extra payment or price adjustment form", terms: "adjustment additional payment extra charge request raise increase lower reduce price amount total", section: "rentals", view: "actions", rental: true, selector: "rental-price-adjustment-tools", focusOnly: true },
  { id: "late-offer", label: "Late rental offer", description: "Prepare a late charge and extension", terms: "late overdue fee extension quote charge days payment link", section: "rentals", view: "actions", rental: true, selector: "admin-late-extension-open" },
  { id: "swap", label: "Change equipment", description: "Prepare an item swap or downgrade", terms: "equipment item gear swap replace replacement exchange downgrade upgrade change quote", section: "rentals", view: "actions", rental: true, selector: "admin-equipment-change", focusOnly: true },
  { id: "review-request", label: "Request a review", description: "Open the renter feedback form", terms: "request send ask renter review rating feedback invitation", section: "rentals", view: "actions", rental: true, selector: "admin-review-request", focusOnly: true },
  { id: "internal-case", label: "Open an internal case", description: "Record an equipment issue for this rental", terms: "open start create report internal insurance case claim damage damaged loss lost item equipment issue", section: "rentals", view: "actions", rental: true, selector: "admin-rental-case", focusOnly: true },
  { id: "manage-rental", label: "Manage rental", description: "Extensions, delivery and item changes", terms: "extend extension prolong longer delivery deliver courier shipping item swap replace replacement exchange change modify booking rental quote review request invoice extra charge late fee", section: "rentals", view: "actions", rental: true },
  { id: "history", label: "Rental history", description: "See this customer’s rentals", terms: "bookings previous past order history", section: "rentals", view: "history" },
  { id: "payments", label: "Saved-card claims", description: "View card claim controls", terms: "payment card charge late fee damage claim deposit hold", section: "billing", view: "payments" },
  { id: "invoices", label: "Invoices", description: "Find invoices and payment records", terms: "invoice receipt billing payment statement", section: "billing", view: "invoices" },
  { id: "credits", label: "Account credit", description: "Manage customer credit", terms: "credit balance store voucher add issue money", section: "billing", view: "credits" },
  { id: "membership", label: "Membership & Encore", description: "Manage plan and tier", terms: "subscription member membership plan encore tier level upgrade downgrade", section: "membership" },
  { id: "verification", label: "Verification review", description: "Review a flagged verification", terms: "didit identity id document verify verification approval decline retry resubmit resubmission restart", section: "verification" },
  { id: "documents", label: "Documents", description: "View customer documents", terms: "documents files proof address identification id verification", section: "documents" },
  { id: "contact", label: "Contact details", description: "View or edit customer details", terms: "phone email name address customer contact details edit change update", section: "overview" },
  { id: "notes", label: "Customer notes", description: "View or add an internal note", terms: "notes comment memo internal", section: "safety", view: "notes" },
  { id: "restriction", label: "Account access", description: "Restrict or restore this account", terms: "ban block blacklist restrict unblock unban restore access account", section: "safety", view: "restriction" },
];

function normalize(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

function distance(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 2) return 3;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++) current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, previous[column - 1] + Number(left[row - 1] !== right[column - 1]));
    previous = current;
  }
  return previous[right.length];
}

const stopWords = new Set(["a", "an", "the", "to", "for", "on", "of", "from", "with", "by", "in", "at", "as", "it", "me", "my", "this", "that", "their", "them", "him", "his", "her", "hers", "you", "your", "someone", "customer", "renter", "booking", "bookings", "rental", "rentals", "how", "what", "where", "do", "does", "did", "i", "can", "could", "would", "should", "is", "are", "was", "has", "have", "please", "want", "need", "give", "get", "send", "show", "see", "open"]);

function searchTokens(value: string) {
  const tokens = normalize(value).slice(0, 100).split(" ").filter(token => token && !stopWords.has(token) && !/^\d+$/.test(token)).slice(0, 8);
  const equipmentChange = tokens.some(token => ["switch", "swap", "change", "replace", "exchange"].includes(token));
  return equipmentChange ? tokens.map(token => token === "switch" ? "swap" : ["camera", "cameras", "lens", "lenses"].includes(token) ? "equipment" : token) : tokens;
}

function hasNegatedAction(value: string) {
  return /\b(?:do not|don t|dont|never|avoid|without|no|not|stop)\b/.test(normalize(value).slice(0, 500));
}

const priceAdjustmentIntent = /\b(?:(?:additional|extra) (?:rental )?(?:payment|charge)|(?:change|adjust|raise|increase|lower|reduce|update) (?:the |this |its )?(?:rental |booking )?(?:price|total)|price adjustment)\b/;
const distinctPaymentIntent = /\b(?:refund|reimburse\w*|cancel\w*|late fee|late charge|overdue|delivery|courier|saved card|card charge|account credit|extend|extension|swap|damage)\b/;

export function findSuggestedAccountControls(query: string) {
  if (!searchTokens(query).length) return [];
  const text = normalize(query).slice(0, 500);
  if (hasNegatedAction(query)) return [];
  if (priceAdjustmentIntent.test(text) && distinctPaymentIntent.test(text) && /\b(?:or|versus)\b/.test(text)) return [];
  const matches = findAccountControls(query);
  if (matches.length) return matches;
  const intents: Array<[string, RegExp]> = [
    ["refund", /\b(?:refund|reimburse|reimbursement)\b/],
    ["invoices", /\b(?:invoice|invoices|receipt|receipts)\b/],
    ["verification", /\b(?:didit|verification|verify)\b/],
    ["extension", /\b(?:extend|extension|prolong)\b/],
    ["delivery", /\b(?:delivery|deliver|courier)\b/],
    ["late-offer", /\b(?:late fee|overdue fee|late charge)\b/],
    ["review-request", /\b(?:request|ask|send)\b.*\b(?:review|feedback|rating)\b/],
    ["internal-case", /\b(?:open|start|create)\b.*\b(?:insurance|case)\b/],
  ];
  const matchingIds = intents.filter(([, pattern]) => pattern.test(text)).map(([id]) => id);
  if (matchingIds.length !== 1) return [];
  return accountControls.filter(control => control.id === matchingIds[0]);
}

export function findAccountControls(query: string, controls = accountControls) {
  const normalized = normalize(query).slice(0, 100);
  if (!normalized) return controls;
  if (hasNegatedAction(query)) return [];
  if (normalized === "return") {
    return ["record-return", "return-time"]
      .map(id => controls.find(control => control.id === id))
      .filter((control): control is AccountControl => Boolean(control));
  }
  const distinctPayment = distinctPaymentIntent.test(normalized);
  if (priceAdjustmentIntent.test(normalized) && !distinctPayment) {
    const priceControl = controls.find(control => control.id === "price-adjustment");
    if (priceControl) return [priceControl];
  }
  const tokens = searchTokens(query);
  if (!tokens.length) return controls;
  const results = controls.filter(control => control.id !== "price-adjustment" || (!distinctPayment && tokens.length >= 2)).map(control => {
    const label = normalize(control.label);
    const words = normalize(`${control.label} ${control.description} ${control.terms}`).split(" ");
    let score = label.includes(normalized) ? 20 : 0;
    let direct = true;
    if (control.id === "review-request" && /\b(?:send|request|ask)\b.*\b(?:review|feedback|rating)\b/.test(normalized)) score += 20;
    for (const token of tokens) {
      const best = Math.max(...words.map(word => word === token ? 8 : word.startsWith(token) && token.length >= 2 ? 5 : token.length >= 4 && distance(word, token) <= (token.length >= 5 ? 2 : 1) ? 2 : 0));
      if (!best) return { control, score: -1, direct: false };
      if (best < 5) direct = false;
      score += best;
    }
    return { control, score, direct };
  }).filter(result => result.score >= 0);
  const hasDirectMatch = results.some(result => result.direct);
  return results.filter(result => !hasDirectMatch || result.direct).sort((left, right) => right.score - left.score).map(result => result.control);
}

export function findInteractiveAccountControls(query: string) {
  const interactiveQuery = query.replace(/\b(?:has(?:n['’]t| not)|have(?:n['’]t| not)|did(?:n['’]t| not)|not)\s+(?:yet\s+)?received\b/gi, "");
  if (normalize(query) && !normalize(interactiveQuery)) return [];
  if (normalize(interactiveQuery) && !searchTokens(interactiveQuery).length) return [];
  const matches = findAccountControls(interactiveQuery);
  return matches.length || !normalize(interactiveQuery) ? matches : findSuggestedAccountControls(interactiveQuery);
}
