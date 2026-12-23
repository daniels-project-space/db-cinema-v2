import { validAdminGafferAdditionDraft, type AdminGafferAdditionDraft } from "../../../shared/adminGafferAdditionDraft";
import { validAdminGafferLateOfferDraft, type AdminGafferLateOfferDraft } from "../../../shared/adminGafferLateOfferDraft";
import { validAdminGafferRemovalDraft, type AdminGafferRemovalDraft } from "../../../shared/adminGafferRemovalDraft";
import { validAdminGafferReturnDraft, type AdminGafferReturnDraft } from "../../../shared/adminGafferReturnDraft";
import { validAdminGafferCancellationDraft, type AdminGafferCancellationDraft } from "../../../shared/adminGafferCancellationDraft";
import { validAdminGafferRefundDraft, type AdminGafferRefundDraft } from "../../../shared/adminGafferRefundDraft";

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
  profileSelector?: string;
  extensionReviewTarget?: string;
  refundDraft?: AdminGafferRefundDraft;
  returnDraft?: AdminGafferReturnDraft;
  cancellationDraft?: AdminGafferCancellationDraft;
  removalDraft?: AdminGafferRemovalDraft;
  lateOfferDraft?: AdminGafferLateOfferDraft;
  additionDraft?: AdminGafferAdditionDraft;
};

const paidStockRecoveryIntent = /\b(?:reconcile|recover|check|review)\b.{0,30}\bpaid (?:rental )?stock\b|\bpaid (?:rental )?stock (?:recovery|reconciliation|review)\b/;

export function isPaidStockRecoveryRequest(question: string) {
  return paidStockRecoveryIntent.test(normalize(question).slice(0, 500));
}

/** Open the existing refund form with a draft. The form still requires review. */
export function openRentalRefundDraft(button: HTMLElement, draft: unknown) {
  if (!validAdminGafferRefundDraft(draft) || !(button instanceof HTMLButtonElement) || button.disabled ||
    button.getAttribute("aria-expanded") === "true") return false;
  button.dataset.refundDraft = JSON.stringify(draft);
  try { button.click(); } finally { delete button.dataset.refundDraft; }
  return true;
}

export function openRentalCancellationDraft(button: HTMLElement, draft: unknown) {
  if (!validAdminGafferCancellationDraft(draft) || !(button instanceof HTMLButtonElement) ||
    button.disabled || button.getAttribute("aria-expanded") === "true") return false;
  button.dataset.cancellationDraft = JSON.stringify(draft);
  try { button.click(); } finally { delete button.dataset.cancellationDraft; }
  return true;
}

export const accountControls: AccountControl[] = [
  { id: "refund", label: "Refund rental", description: "Return a rental payment", terms: "return money reimburse reimbursement refund repay pay back specific item equipment gear", section: "rentals", view: "actions", rental: true, selector: "rental-action-refund" },
  { id: "dates", label: "Change rental dates", description: "Reschedule this rental", terms: "reschedule move dates postpone timing change", section: "rentals", view: "actions", rental: true, selector: "rental-action-reschedule" },
  { id: "pickup", label: "Change pickup time", description: "Adjust collection time", terms: "pickup collection handover change reschedule time", section: "rentals", view: "actions", rental: true, selector: "rental-action-pickup-time" },
  { id: "return-time", label: "Change return time", description: "Adjust the return time", terms: "return dropoff drop off time change", section: "rentals", view: "actions", rental: true, selector: "rental-action-return-time" },
  { id: "handover-plan", label: "Pickup & delivery details", description: "See addresses, delivery type and times", terms: "handover plan delivery address postcode dispatch courier pickup collection return location meeting instructions schedule times", section: "rentals", view: "actions", rental: true, selector: "admin-handover-summary", focusOnly: true },
  { id: "add-item", label: "Add equipment", description: "Add an item to this rental", terms: "gear equipment add item extra kit", section: "rentals", view: "actions", rental: true, selector: "rental-action-add-item" },
  { id: "addition-review", label: "Equipment addition review", description: "See payment and recovery for the current equipment addition", terms: "equipment addition status payment recovery", section: "rentals", view: "actions", rental: true, selector: "active-rental-addition-recovery", focusOnly: true },
  { id: "record-pickup", label: "Mark picked up", description: "Open the pickup control", terms: "handover picked up collected collection out start rental equipment item items gear kit", section: "rentals", view: "actions", rental: true, selector: "rental-action-pickup", focusOnly: true },
  { id: "pickup-stock-review", label: "Pickup stock review", description: "See the Rental Manager stock warning for this rental", terms: "pickup collection handover stock check review conflict blocking blocked warning manager", section: "rentals", view: "actions", rental: true, selector: "rental-pickup-stock-review", focusOnly: true },
  { id: "paid-stock-recovery", label: "Reconcile paid stock", description: "Review the existing paid booking’s stock recovery control", terms: "paid stock reconciliation recover date transfer pending inventory manager", section: "rentals", view: "actions", rental: true, selector: "paid-rental-stock-reconcile", focusOnly: true },
  { id: "manager-sync-status", label: "Rental Manager sync", description: "Check whether Rental Manager received this rental’s latest update", terms: "rental manager sync sync status delivery retry update", section: "rentals", view: "actions", rental: true, selector: "rental-manager-sync-status", focusOnly: true },
  { id: "pickup-correction", label: "Pickup correction", description: "Review and correct recorded handover quantities", terms: "fix incorrect mistaken pickup handover record correction recorded quantities item collection", section: "rentals", view: "actions", rental: true, selector: "rental-action-pickup-correction" },
  { id: "record-return", label: "Mark returned", description: "Record the equipment return or finish its statement", terms: "return returned check in close finish equipment item items back return statement resume continue", section: "rentals", view: "actions", rental: true, selector: "rental-action-return" },
  { id: "cancellation-settlement", label: "Cancellation settlement", description: "Check the saved cancellation refund or credit choice and recovery", terms: "cancelled cancellation settlement recovery refund credit choice email processing retry", section: "rentals", view: "actions", rental: true, selector: "operator-cancellation-settlement", focusOnly: true },
  { id: "cancel", label: "Cancel rental", description: "Open cancellation options", terms: "cancellation cancel terminate booking", section: "rentals", view: "actions", rental: true, selector: "rental-action-cancel" },
  { id: "delivery", label: "Delivery quote", description: "Quote delivery or check an existing quote", terms: "delivery deliver collection courier shipping quote one way round trip", section: "rentals", view: "actions", rental: true, selector: "admin-delivery-panel", focusOnly: true },
  { id: "extension", label: "Extension requests", description: "Review requests to extend this rental", terms: "extend extension prolong longer extra days return request", section: "rentals", view: "actions", rental: true, selector: "rental-extension-panel", focusOnly: true },
  { id: "customer-requests", label: "Customer requests", description: "Review requested changes and earlier decisions for this rental", terms: "customer renter pending review change requests history", section: "rentals", view: "actions", rental: true, selector: "rental-customer-requests", focusOnly: true },
  { id: "price-adjustment", label: "Change rental total", description: "Open the extra payment or price adjustment form", terms: "adjustment additional payment extra charge request raise increase lower reduce price amount total", section: "rentals", view: "actions", rental: true, selector: "rental-price-adjustment-tools", focusOnly: true },
  { id: "late-offer", label: "Late rental offer", description: "Prepare a late charge and extension", terms: "late overdue fee extension quote charge days payment link", section: "rentals", view: "actions", rental: true, selector: "admin-late-extension-open" },
  { id: "swap", label: "Change equipment", description: "Prepare an item swap or downgrade", terms: "equipment item gear swap replace replacement exchange downgrade upgrade change quote", section: "rentals", view: "actions", rental: true, selector: "admin-equipment-change", focusOnly: true },
  { id: "swap-review", label: "Review equipment change", description: "Open the saved equipment payment or stock review", terms: "equipment change needs review swap recovery", section: "rentals", view: "actions", rental: true, selector: "admin-equipment-change-review", focusOnly: true },
  { id: "review-request", label: "Request a review", description: "Open the renter feedback form", terms: "request send ask renter review rating feedback invitation", section: "rentals", view: "actions", rental: true, selector: "admin-review-request", focusOnly: true },
  { id: "internal-case", label: "Open an internal case", description: "Record an equipment issue for this rental", terms: "open start create report internal insurance case claim damage damaged loss lost item equipment issue", section: "rentals", view: "actions", rental: true, selector: "admin-rental-case", focusOnly: true },
  { id: "case-history", label: "Return inspection & cases", description: "See the saved case history for this rental", terms: "case history open cases closed cases inspection review status", section: "rentals", view: "actions", rental: true, selector: "admin-return-inspection-history", focusOnly: true },
  { id: "manage-rental", label: "Manage rental", description: "Extensions, delivery and item changes", terms: "extend extension prolong longer delivery deliver courier shipping item swap replace replacement exchange change modify booking rental quote review request invoice extra charge late fee", section: "rentals", view: "actions", rental: true },
  { id: "history", label: "Rental history", description: "See this customer’s rentals", terms: "bookings previous past order history", section: "rentals", view: "history" },
  { id: "payments", label: "Saved-card claims", description: "View card claim controls", terms: "payment card charge late fee damage claim deposit hold", section: "billing", view: "payments" },
  { id: "subscription-credit-recovery", label: "Subscription credit recovery", description: "Review missing membership invoice credits", terms: "subscription membership invoice credit recovery missing sync failed monthly", section: "billing", view: "invoices", profileSelector: "membership-invoice-recovery" },
  { id: "invoices", label: "Invoices", description: "Find invoices and payment records", terms: "invoice receipt billing payment statement", section: "billing", view: "invoices" },
  { id: "checkout-payment-status", label: "Checkout payment status", description: "Check the payment recorded for this rental", terms: "checkout paid payment status card credit payment evidence", section: "rentals", view: "actions", rental: true, selector: "rental-checkout-payment-status", focusOnly: true },
  { id: "credits", label: "Account credit", description: "Manage customer credit", terms: "credit balance store voucher add issue money", section: "billing", view: "credits" },
  { id: "credit-history", label: "Account credit history", description: "See credit entries and adjustments", terms: "credit ledger history receipts entries balance adjustments", section: "billing", view: "credits", profileSelector: "account-credit-history" },
  { id: "membership-access", label: "Rental access & Encore", description: "Manage access and earned-tier overrides", terms: "rental access tier encore level override discount membership", section: "membership", profileSelector: "admin-account-level" },
  { id: "subscription-billing", label: "Subscription billing", description: "Open the subscription billing panel", terms: "stripe subscription billing payment renewal portal plan status", section: "membership", profileSelector: "admin-membership-plan" },
  { id: "membership", label: "Membership & Encore", description: "Manage plan and tier", terms: "subscription member membership plan encore tier level upgrade downgrade", section: "membership" },
  { id: "verification", label: "Verification review", description: "Review a flagged verification", terms: "didit identity id document verify verification approval decline retry resubmit resubmission restart", section: "verification" },
  { id: "documents", label: "Documents", description: "View customer documents", terms: "documents files proof address identification id verification", section: "documents" },
  { id: "retention-history", label: "Document retention history", description: "Review verification archive retention", terms: "verification document retention archive history closure evidence deletion", section: "documents", profileSelector: "verification-retention-history" },
  { id: "contact", label: "Contact details", description: "View or edit customer details", terms: "phone email name address customer contact details edit change update", section: "overview" },
  { id: "guest-rental-linking", label: "Guest rental linking", description: "Review linking for this customer", terms: "guest booking rental claim link email", section: "overview" },
  { id: "notes", label: "Customer notes", description: "View or add an internal note", terms: "notes comment memo internal", section: "safety", view: "notes" },
  { id: "restriction", label: "Account access", description: "Restrict or restore this account", terms: "ban block blacklist restrict unblock unban restore access account", section: "safety", view: "restriction" },
  { id: "rental-refund-status", label: "Rental refund status", description: "See confirmed and pending rental refunds", terms: "refund status pending processing approval check", section: "rentals", view: "actions", rental: true, selector: "rental-financial-summary", focusOnly: true },
  { id: "deposit-refund-status", label: "Deposit refund status", description: "Check the return settlement and Stripe approval", terms: "deposit security refund status pending approval check", section: "rentals", view: "actions", rental: true, selector: "deposit-refund-status", focusOnly: true },
  { id: "no-handover-closure", label: "Close without pickup", description: "Check a paid rental that was never collected", terms: "close without pickup no handover no show closure expired verification no collection", section: "rentals", view: "actions", rental: true, selector: "no-handover-assessment", focusOnly: true },
  { id: "insurance-capacity", label: "Insurance capacity review", description: "Open the overlapping rental insurance limit check", terms: "recheck insurance capacity exposure overlapping bookings equipment value limit 12000", section: "rentals", view: "actions", rental: true, selector: "rental-insurance-capacity-review", focusOnly: true },
  { id: "booking-confirmation-retry", label: "Retry booking confirmation", description: "Open confirmation recovery after payment and verification passed", terms: "retry recover failed booking confirmation didit verification passed payment", section: "rentals", view: "actions", rental: true, selector: "paid-didit-confirmation-retry", focusOnly: true },
];

export function findRentalControlTarget(root: HTMLElement, testId: string, extensionReviewTarget?: string) {
  if (extensionReviewTarget !== undefined) {
    if (testId !== "extension-review" || !/^[a-f0-9]{64}$/.test(extensionReviewTarget)) return null;
    return root.querySelector<HTMLElement>(`[data-testid="extension-review"][data-extension-review-target="${extensionReviewTarget}"]`);
  }
  const selector = testId === "admin-equipment-change"
    ? '[data-testid="admin-equipment-change"], [data-testid="active-exchange-quote"]'
    : testId === "active-rental-addition-recovery" ? '[data-active-rental-addition="true"]'
    : `[data-testid="${testId}"]`;
  return root.querySelector<HTMLElement>(selector);
}

export function focusOpenedRentalControl(focusTarget: HTMLElement, root: ParentNode) {
  const closeButton = focusTarget.closest('[role="dialog"]')?.querySelector<HTMLElement>('[aria-label="Close booking details and controls"]') ?? null;
  let passes = 0;
  const focus = () => {
    if (!focusTarget.isConnected || !root.contains(focusTarget) || focusTarget.closest('[aria-hidden="true"]')) return;
    const active = document.activeElement;
    const stolenBySummary = active instanceof HTMLElement && active.tagName === "SUMMARY" && active !== focusTarget;
    if (active !== focusTarget && (passes === 0 || active === closeButton || active === document.body || stolenBySummary)) focusTarget.focus();
    if (passes >= 30) return;
    if (passes < 2 || active === closeButton || active === document.body || stolenBySummary) {
      passes += 1;
      window.requestAnimationFrame(focus);
    }
  };
  focus();
}

export function unavailableRentalControlMessage(root: HTMLElement, control: HTMLButtonElement, label: string) {
  const describedBy = control.getAttribute("aria-describedby")?.trim();
  const reason = describedBy?.split(/\s+/).map(id => {
    const description = control.ownerDocument.getElementById(id);
    return description && root.contains(description) ? description.textContent?.trim().replace(/\s+/g, " ") : null;
  }).filter(Boolean).join(" ") || control.title.trim();
  return reason || `“${label}” is unavailable for this rental. Check its status and open requests.`;
}

function normalize(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

const accountPanelAliases = new Map([
  ["notes", "notes"],
  ["verification documents", "documents"],
  ["membership", "membership"],
  ["encore", "membership"],
  ["subscription", "membership"],
]);

export function findNamedAccountPanel(subject: string) {
  const name = normalize(subject).replace(/^the /, "").replace(/^(?:customer|renter)(?: s)? /, "");
  const id = accountPanelAliases.get(name);
  return accountControls.find(control => control.id === id || normalize(control.label) === name);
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

const noHandoverClosureIntent = /\b(?:clos(?:e|ing)(?: (?:this|the|their|a|paid|rental|booking)){0,4} without (?:pickup|collection|handover)|(?:no handover|no show) closure)\b/;

export function isNoHandoverClosureRequest(question: string) {
  return noHandoverClosureIntent.test(normalize(question).slice(0, 500));
}

function hasNegatedAction(value: string) {
  const text = normalize(value).slice(0, 500).replace(noHandoverClosureIntent, "close uncollected rental");
  return /\b(?:do not|don t|dont|never|avoid|without|no|not|stop)\b/.test(text);
}

const membershipControlIntent = /\b(?:change|switch|swap|upgrade|downgrade|extend|renew) (?:to |from )?(?:(?:the|a|an|this|their|his|her|my|our) )?(?:(?:customer|renter) s )?(?:membership|subscription|encore|plan|tier)\b/;
const withdrawPriceProposalIntent = /\b(?:cancel|withdraw|void) (?:(?:the|an?|this|current|existing|proposed|pending|unpaid) )*\b(?:price (?:change )?proposal|(?:extra|additional) (?:rental )?payment(?: (?:proposal|link))?)\b/;
const handoverDateChangeIntent = /\b(?:change|move|reschedule|update) (?:(?:the|this|their|rental|booking) )*(?:pickup|collection|return|drop off|dropoff)(?: and (?:pickup|collection|return|drop off|dropoff))? (?:dates?|days?)\b/;
const handoverClockValue = /\b(?:earlier|later|back|forward|\d{1,2}(?: \d{2})? ?(?:am|pm)|\d{1,2} \d{2})\b/;
const handoverClockChange = /\b(?:change|move|reschedule|update|adjust|push|bring|set)\b/;
const pickupTimeWords = /\b(?:pickup|pick up|collection)\b/;
const returnTimeWords = /\b(?:return|drop off|dropoff)\b/;
const deliveryQuoteCancellation = /\b(?:cancel|withdraw|void) (?:(?:the|a|an|this|their|current|existing|pending|unpaid) )*(?:delivery quote|courier quote|delivery payment link)\b/;
const contactReadIntent = /\b(?:what is|what s|find|open|show|view|look up|where is|where s)\b.{0,30}\b(?:phone number|contact details|renter email|customer email)\b/;
const handoverDetailsIntent = /\b(?:pickup and delivery details|handover (?:details|plan|summary)|(?:show|find|view|copy)\b.{0,30}\b(?:delivery|dispatch|courier|pickup|return|collection) (?:address|postcode|location|meeting point|instructions)|where (?:do|does|should|can) (?:they|the renter|the customer) (?:collect|pick up|drop off|return))\b/;
const verificationReviewIntent = /\b(?:review|restart|retry|resubmit|approve|decline|reject|reset|reopen)\b.{0,32}\b(?:didit|verification|identity check)\b/;
const bookingConfirmationRetryIntent = /\b(?:retry|resume|recover|recheck) (?:(?:the|this|failed|paid) )*(?:(?:booking|rental) confirmation|confirmation (?:for|of) (?:the |this )?(?:booking|rental))\b|\b(?:booking|rental) confirmation (?:failed|retry|recovery)\b|\b(?:didit|verification) (?:has )?(?:passed|approved)\b.{0,45}\b(?:booking|rental) (?:still )?(?:needs confirmation|pending confirmation)\b/;
const accountCreditIntent = /\b(?:add|issue|grant|give|remove|revoke)\b.{0,36}\b(?:goodwill|account|store|customer) credit\b/;
const creditBalanceIntent = /\b(?:credit (?:balance|history|expiry)|(?:available|account|store) credit)\b|\bhow much (?:account )?credit\b/;
const editContactIntent = /\b(?:edit|change|update|correct)\b.{0,25}\b(?:phone number|email address|contact details|billing address)\b/;
const pickupCorrectionIntent = /\b(?:pickup correction|handover correction|(?:correct|fix) (?:the |our |a )?(?:pickup|handover) record|(?:incorrect|wrong|mistaken) (?:pickup|handover) (?:record|quantit(?:y|ies)))\b/;
const pickupStockReviewIntent = /\b(?:pickup|pick up|collection|handover) (?:stock|(?:is |was |still )?blocked)\b|\b(?:is|was) (?:pickup|pick up|collection|handover) (?:still )?blocked\b|\bstock (?:(?:before|at|for|blocking|blocks) (?:the )?|(?:review|warning|conflict) (?:for|before|at) (?:the )?)(?:pickup|pick up|collection|handover)\b/;
const managerSyncIntent = /\brental manager (?:sync|update|delivery receipt)\b|\bsync(?:ed|ing)? (?:to|with) rental manager\b/;
const insuranceCapacityIntent = /\b(?:insurance (?:capacity|limit|exposure)|renter exposure review|overlapping (?:rentals|bookings)\b.{0,30}\b(?:insurance|equipment value|limit))\b/;
const additionReviewIntent = /\b(?:equipment|item|gear) addition (?:status|payment|recovery|review)\b|\b(?:check|review|show|view|recover)\b.{0,30}\b(?:equipment|item|gear) addition\b/;
const swapReviewIntent = /\b(?:equipment change|swap|exchange) (?:needs review|status|payment|recovery|review)\b|\b(?:review|check|show|view|recover)\b.{0,25}\b(?:equipment change|swap|exchange)\b/;
const caseHistoryIntent = /\b(?:case history|return inspection and cases|existing (?:(?:damage|loss|theft|internal|insurance|rental) )?cases?)\b/;
const customerRequestsIntent = /\b(?:(?:customer|renter)(?: s)? (?:pending )?(?:change )?|(?:pending )?rental change )requests\b(?! (?:a|an|the|to|for)\b)/;
const recordReturnIntent = /\b(?:mark|record|check in)\b.{0,20}\b(?:returned|back)\b|\bcheck in (?:the |this |a )?(?:rented )?(?:gear|equipment|items?|kit|rental|booking)\b|\b(?:finish|resume|continue|complete) (?:the |this |a )?(?:rental )?return (?:statement|record|form)\b/;
const addEquipmentIntent = /\b(?:add|include)\b.{0,65}\b(?:equipment|gear|items?|kits?|cameras?|lenses|lens|tripods?|lights?|microphones?|mics?|batter(?:y|ies)|monitors?|gimbals?|recorders?|accessor(?:y|ies))\b/;
const depositRefundIntent = /\bdeposit\b.{0,40}\brefund(?:ed|ing)?\b|\brefund(?:ed|ing)?\b.{0,40}\bdeposit\b/;
const savedCardClaimsIntent = /\b(?:saved )?card claims?\b|\b(?:saved card|card) (?:claim )?allowance\b/;
const checkoutPaymentStatusIntent = /\bcheckout payment (?:status|evidence)\b|\b(?:was|is|has) (?:this|the) (?:rental|booking) (?:been )?paid(?: for)?\b|\b(?:did|has) (?:the |our |this )?(?:checkout )?payment (?:go|gone) through\b|\b(?:check|see|show|confirm) (?:if|whether) (?:the |this |our )?(?:renter|customer) (?:has |had )?paid(?: for (?:the |this )?(?:rental|booking))?\b/;
// A payment link for an extra rental amount belongs in the price proposal form.
// Delivery, damage, refunds and extensions have their own settlement controls.
const extraPaymentLinkIntent = /\b(?:payment link|payment request)\b.{0,45}\b(?:extra|additional|increase|difference)\b|\b(?:extra|additional)\b.{0,25}\b(?:payment link|payment request)\b/;
const refundStatusIntent = /\brefund(?:ed|s)?\b/;
const refundNavigation = /^(?:please )?(?:(?:can|could) you )?(?:open|review|find|show(?: me)?) (?:(?:the|this|our) )?(?:(?:pending|existing) )?(?:(?:rental|deposit) )?refund (?:status|in stripe)(?: for (?:this|the) (?:rental|booking))?(?: please)?$/;
const itemCreditIntent = /\bcredit\b\s*(?::\s*)?for\b.{0,65}\b(?:equipment|gear|items?|kits?|cameras?|lenses|lens|tripods?|lights?|microphones?|mics?|batter(?:y|ies)|monitors?|gimbals?|recorders?|accessor(?:y|ies)|fx\s*[36]|a7s)\b/i;

export function isItemCreditRequest(text: string) {
  return itemCreditIntent.test(text.slice(0, 500));
}

export function isPickupStockReviewRequest(question: string) {
  return pickupStockReviewIntent.test(normalize(question).slice(0, 500));
}

export function isRefundNavigationRequest(question: string) {
  return refundNavigation.test(normalize(question));
}

function isRentalRefundStatusIntent(text: string) {
  return refundStatusIntent.test(text) &&
    (refundNavigation.test(text) ||
      /\bwhere\s+(?:is|has|did)\b.{0,60}\brefund(?:ed|s)?\b/.test(text) ||
      /\b(?:when|how long|why|has|did)\b.{0,60}\brefund(?:ed|s)?\b.{0,40}\b(?:arrive|arrived|reach|reached|take|taking|received|gone|processed|processing)\b/.test(text) ||
      /\b(?:status|check|track|pending|processing|approval|went through|gone through|completed|received|been refunded)\b/.test(text));
}

const cancellationSettlementIntent = /\b(?:cancellation|cancelled rental|canceled rental)\s+(?:settlement|refund choice|credit choice|choice email)\b|\b(?:refund|credit)\s+(?:or|and)\s+(?:refund|credit)\s+choice\b/;

function specificControlIntent(query: string) {
  const text = normalize(query).slice(0, 500);
  if (/\b(?:document|verification|archive) retention (?:history|review)\b|\b(?:review|open|check) (?:document )?retention\b/.test(text)) return "retention-history";
  if (/\b(?:account |store )?credit (?:history|ledger|entries|receipts)\b/.test(text)) return "credit-history";
  if (/\b(?:subscription|stripe) billing\b|\b(?:open|view|manage) (?:the )?billing (?:portal|settings)\b/.test(text)) return "subscription-billing";
  if (/\b(?:rental access|encore (?:tier|level) override|access tier)\b/.test(text)) return "membership-access";
  if (cancellationSettlementIntent.test(text)) return "cancellation-settlement";
  if (/\b(?:subscription|membership|plan)\b/.test(text) && /\b(?:credit|credits)\b/.test(text) &&
      /\b(?:missing|failed|sync|recover|recovery|restore|invoice|invoices)\b/.test(text)) return "subscription-credit-recovery";
  if (membershipControlIntent.test(text)) return "membership";
  if (noHandoverClosureIntent.test(text)) return "no-handover-closure";
  if (deliveryQuoteCancellation.test(text)) return "delivery";
  if (withdrawPriceProposalIntent.test(text) && !/\b(?:refund|reimburse|deposit|late|overdue|delivery|courier|membership|subscription|extension|swap|damage)\b/.test(text)) return "price-adjustment";
  if (depositRefundIntent.test(text)) return "deposit-refund-status";
  if (isRentalRefundStatusIntent(text)) return "rental-refund-status";
  if (isItemCreditRequest(text)) return "refund";
  if (savedCardClaimsIntent.test(text)) return "payments";
  if (checkoutPaymentStatusIntent.test(text)) return "checkout-payment-status";
  if (handoverDetailsIntent.test(text)) return "handover-plan";
  if (additionReviewIntent.test(text)) return "addition-review";
  if (swapReviewIntent.test(text)) return "swap-review";
  if (bookingConfirmationRetryIntent.test(text)) return "booking-confirmation-retry";
  if (insuranceCapacityIntent.test(text)) return "insurance-capacity";
  if (verificationReviewIntent.test(text)) return "verification";
  if (accountCreditIntent.test(text) || creditBalanceIntent.test(text)) return "credits";
  if (editContactIntent.test(text) || contactReadIntent.test(text)) return "contact";
  if (pickupCorrectionIntent.test(text)) return "pickup-correction";
  if (paidStockRecoveryIntent.test(text)) return "paid-stock-recovery";
  if (pickupStockReviewIntent.test(text)) return "pickup-stock-review";
  if (managerSyncIntent.test(text)) return "manager-sync-status";
  if (caseHistoryIntent.test(text)) return "case-history";
  if (customerRequestsIntent.test(text)) return "customer-requests";
  if (recordReturnIntent.test(text)) return "record-return";
  if (/\b(?:request|send)(?: a| the)? (?:review|feedback|rating)(?: request| invitation)?\b/.test(text)) return "review-request";
  if (/\b(?:mark|record)(?: this| the)? (?:rental as returned|return)\b(?! (?:time|date))/.test(text)) return "record-return";
  if (/\b(?:late fee|late charge|overdue fee|late payment link)\b/.test(text)) return "late-offer";
  if (/\b(?:extend|extension|prolong)\b/.test(text) && !/\b(?:late|overdue|refund|delivery|courier|swap|damage|credit|pickup time|collection time)\b/.test(text)) return "extension";
  if (/\b(?:delivery|deliver|courier)\b/.test(text) && /\b(?:quote|price|pricing|cost|one way|two way|both ways|change|switch)\b/.test(text)
    && !/\b(?:refund|late|overdue|swap|damage)\b/.test(text)) return "delivery";
  if (handoverDateChangeIntent.test(text)) return "dates";
  if (handoverClockChange.test(text) && handoverClockValue.test(text) &&
      !/\b(?:date|dates|day|days|refund|delivery|charge|extension)\b/.test(text)) {
    const pickup = pickupTimeWords.test(text);
    const returns = returnTimeWords.test(text);
    if (pickup !== returns) return pickup ? "pickup" : "return-time";
  }
  if (/\b(?:pickup|collection)\b/.test(text) && /\b(?:time|hour)\b/.test(text)) return "pickup";
  if (/\b(?:return|drop off|dropoff)\b/.test(text) && /\b(?:time|hour)\b/.test(text)) return "return-time";
  if (/\b(?:rental|booking)\b/.test(text) && /\b(?:reschedule|move)\b/.test(text)
    && !/\b(?:time|hour|refund|late|delivery|swap|equipment|item)\b/.test(text)) return "dates";
  if (/\b(?:rental|booking)\b/.test(text) && /\b(?:change|reschedule|move)\b/.test(text)
    && /\b(?:date|dates|day|days|week)\b/.test(text) && !/\b(?:pickup time|return time|refund|late|delivery|swap)\b/.test(text)) return "dates";
  if (addEquipmentIntent.test(text)) return "add-item";
  if (/\b(?:swap|replace|replacement|exchange|downgrade|upgrade)\b/.test(text)
    || (/\b(?:change|switch)\b/.test(text) && /\b(?:equipment|gear|item|kit|camera|lens)\b/.test(text))) return "swap";
  if (extraPaymentLinkIntent.test(text) && !distinctPaymentIntent.test(text)) return "price-adjustment";
  if (/\b(?:price|rental|payment|amount|balance)\s+difference\b|\b(?:pay|collect|request|charge)\b.{0,40}\b(?:difference|balance due|amount due)\b|\bpayment link\b.{0,40}\b(?:difference|extra|balance|amount)\b/.test(text)
    && !/\b(?:refund|reimburse|cancel|late|overdue|delivery|courier|saved card|card charge|account credit|extend|extension)\b/.test(text)) return "price-adjustment";
  return null;
}

const priceAdjustmentIntent = /\b(?:(?:additional|extra) (?:rental )?(?:payment|charge)|(?:change|adjust|raise|increase|lower|reduce|update) (?:the |this |its )?(?:rental |booking )?(?:price|total)|price adjustment)\b/;
const distinctPaymentIntent = /\b(?:refund|reimburse\w*|cancel\w*|late fee|late charge|overdue|delivery|courier|saved card|card charge|account credit|extend|extension|swap|damage)\b/;
const coordinatedControlIntents: Array<[string, RegExp]> = [
  ["subscription-credit-recovery", /\b(?:subscription|membership|plan)\b.{0,30}\bcredit\b.{0,25}\b(?:recovery|sync|missing|failed)\b/],
  ["refund", /\b(?:refund|reimburse\w*|repay|pay back)\b/],
  ["cancel", /\b(?:cancel|cancellation)\b/],
  ["no-handover-closure", noHandoverClosureIntent],
  ["dates", /\b(?:change|move|reschedule|update) (?:(?:the|this|their|rental|booking) )*(?:(?:pickup|collection|return|drop off|dropoff)(?: and (?:pickup|collection|return|drop off|dropoff))? )?(?:dates?|days?)\b/],
  ["handover-plan", handoverDetailsIntent],
  ["pickup-time", /\b(?:pickup|collection)\b.{0,20}\b(?:time|hour)\b|\b(?:time|hour)\b.{0,20}\b(?:pickup|collection)\b/],
  ["return-time", /\b(?:return|drop off|dropoff)\b.{0,20}\b(?:time|hour)\b|\b(?:time|hour)\b.{0,20}\b(?:return|drop off|dropoff)\b/],
  ["delivery", /\b(?:quote|pricing?|cost|change|switch)\b.{0,30}\b(?:delivery|deliver|courier)\b|\b(?:delivery|deliver|courier)\b.{0,30}\b(?:quote|pricing?|cost|change|switch)\b/],
  ["extension", /\b(?:extend|extension|prolong)\b/],
  ["swap", /\b(?:swap|replace|replacement|exchange|downgrade|upgrade)\b|\b(?:change|switch)\b.{0,20}\b(?:equipment|gear|item|kit|camera|lens)\b/],
  ["add-item", addEquipmentIntent],
  ["late-offer", /\b(?:late fee|late charge|overdue fee|late payment link)\b/],
  ["record-return", recordReturnIntent],
  ["record-pickup", /\b(?:mark|record)\b.{0,20}\b(?:picked up|collected)\b/],
  ["pickup-correction", pickupCorrectionIntent],
  ["paid-stock-recovery", paidStockRecoveryIntent],
  ["pickup-stock-review", pickupStockReviewIntent],
  ["manager-sync-status", managerSyncIntent],
  ["insurance-capacity", insuranceCapacityIntent],
  ["booking-confirmation-retry", bookingConfirmationRetryIntent],
  ["addition-review", additionReviewIntent],
  ["swap-review", swapReviewIntent],
  ["price-adjustment", /\b(?:(?:additional|extra) (?:rental )?(?:payment|charge)|(?:change|adjust|raise|increase|lower|reduce|update) (?:the |this |its )?(?:rental |booking )?(?:price|total)|price adjustment)\b|\b(?:payment link|payment request)\b.{0,45}\b(?:extra|additional|increase|difference)\b|\b(?:extra|additional)\b.{0,25}\b(?:payment link|payment request)\b/],
  ["payments", savedCardClaimsIntent],
  ["checkout-payment-status", checkoutPaymentStatusIntent],
  ["review-request", /\b(?:request|send|ask for)\b.{0,25}\b(?:review|rating|feedback)\b/],
  ["case-history", caseHistoryIntent],
  ["customer-requests", customerRequestsIntent],
  ["internal-case", /\b(?:open|start|create|file|record)\b.{0,25}\b(?:case|insurance claim)\b/],
  ["verification", verificationReviewIntent],
  ["credits", new RegExp(`${accountCreditIntent.source}|${creditBalanceIntent.source}`)],
  ["contact", editContactIntent],
  ["item-credit", itemCreditIntent],
  ["restriction", /\b(?:restrict|restore|suspend|block|unblock|ban|unban)\b.{0,25}\b(?:account|customer|renter)\b/],
];

function hasCoordinatedControlIntents(query: string) {
  const raw = query.slice(0, 500);
  if (!/\b(?:and|then|also|plus|or|versus)\b|[,;]/i.test(raw)) return false;
  const text = normalize(raw);
  const otherActions = text.replace(membershipControlIntent, "").replace(cancellationSettlementIntent, "");
  const proposalWithdrawal = withdrawPriceProposalIntent.exec(otherActions);
  const deliveryWithdrawal = deliveryQuoteCancellation.exec(otherActions);
  const remainingActions = otherActions.replace(proposalWithdrawal?.[0] ?? "", "").replace(deliveryWithdrawal?.[0] ?? "", "");
  const itemCredit = isItemCreditRequest(remainingActions);
  const inspectingCases = caseHistoryIntent.test(remainingActions);
  const matched = coordinatedControlIntents.filter(([id, pattern]) =>
    !(id === "credits" && (itemCredit || /\b(?:subscription|membership|plan)\b.{0,30}\bcredit\b.{0,25}\b(?:recovery|sync|missing|failed)\b/.test(remainingActions))) && ((id === "price-adjustment" && proposalWithdrawal) || (id === "delivery" && deliveryWithdrawal) ||
      pattern.test(id === "internal-case" && inspectingCases ? remainingActions.replace(caseHistoryIntent, "") : remainingActions)));
  const clockIntents = handoverClockChange.test(remainingActions) && handoverClockValue.test(remainingActions) &&
    !handoverDateChangeIntent.test(remainingActions)
    ? Number(pickupTimeWords.test(remainingActions) && !matched.some(([id]) => id === "pickup-time")) +
      Number(returnTimeWords.test(remainingActions) && !matched.some(([id]) => id === "return-time"))
    : 0;
  return matched.length + clockIntents + Number(otherActions !== text) > 1;
}

export function findSuggestedAccountControls(query: string) {
  if (!searchTokens(query).length) return [];
  const text = normalize(query).slice(0, 500);
  if (hasNegatedAction(query)) return [];
  if (hasCoordinatedControlIntents(query)) return [];
  if (priceAdjustmentIntent.test(text) && distinctPaymentIntent.test(text) && /\b(?:or|versus)\b/.test(text)) return [];
  const specificIntent = specificControlIntent(query);
  if (specificIntent) return accountControls.filter(control => control.id === specificIntent);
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
  if (hasCoordinatedControlIntents(query)) return [];
  if (normalized === "return") {
    return ["record-return", "return-time"]
      .map(id => controls.find(control => control.id === id))
      .filter((control): control is AccountControl => Boolean(control));
  }
  const exactLabel = controls.find(control => normalize(control.label) === normalized);
  if (exactLabel) return [exactLabel];
  const specificIntent = specificControlIntent(query);
  if (specificIntent) {
    const target = controls.find(control => control.id === specificIntent);
    if (target) return [target];
  }
  const distinctPayment = distinctPaymentIntent.test(normalized);
  if (priceAdjustmentIntent.test(normalized) && !distinctPayment) {
    const priceControl = controls.find(control => control.id === "price-adjustment");
    if (priceControl) return [priceControl];
  }
  const tokens = searchTokens(query);
  if (!tokens.length) return controls;
  const results = controls.filter(control =>
    control.id !== "cancellation-settlement" && control.id !== "deposit-refund-status" && control.id !== "rental-refund-status" && control.id !== "checkout-payment-status" && control.id !== "no-handover-closure" && control.id !== "pickup-stock-review" &&
    (control.id !== "price-adjustment" || (!distinctPayment && tokens.length >= 2))).map(control => {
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
  const matched = results.filter(result => !hasDirectMatch || result.direct).sort((left, right) => right.score - left.score).map(result => result.control);
  // “Manage rental” is the broad overview. Keep it out of a focused result
  // when a concrete rental action already matches, so the same task is not
  // offered twice under two different labels.
  return matched.some(control => control.rental && control.id !== "manage-rental")
    ? matched.filter(control => control.id !== "manage-rental")
    : matched;
}

export function findInteractiveAccountControls(query: string) {
  const interactiveQuery = query.replace(/\b(?:has(?:n['’]t| not)|have(?:n['’]t| not)|did(?:n['’]t| not)|not)\s+(?:yet\s+)?received\b/gi,
    /\brefund(?:ed|s)?\b/i.test(query) ? " received" : "");
  if (normalize(query) && !normalize(interactiveQuery)) return [];
  if (normalize(interactiveQuery) && !searchTokens(interactiveQuery).length) return [];
  const matches = findAccountControls(interactiveQuery);
  return matches.length || !normalize(interactiveQuery) ? matches : findSuggestedAccountControls(interactiveQuery);
}

/** Open the guarded inspection form with a review-email preference only. */
export function openRentalReturnDraft(button: HTMLElement, draft: unknown) {
  if (!validAdminGafferReturnDraft(draft) || !(button instanceof HTMLButtonElement) ||
    button.disabled || button.getAttribute("aria-expanded") === "true") return false;
  button.dataset.returnDraft = JSON.stringify(draft);
  try { button.click(); } finally { delete button.dataset.returnDraft; }
  return true;
}

/** Open the equipment form with a selected line. Its own quote and confirmation remain mandatory. */
export function openRentalRemovalDraft(element: HTMLElement, draft: unknown) {
  if (!validAdminGafferRemovalDraft(draft) || !(element instanceof HTMLDetailsElement)) return false;
  return element.dispatchEvent(new CustomEvent("admin-gaffer-removal-draft", { detail: draft, cancelable: true }));
}

export function openRentalLateOfferDraft(button: HTMLElement, draft: unknown) {
  if (!validAdminGafferLateOfferDraft(draft) || !(button instanceof HTMLButtonElement) ||
      button.disabled || button.getAttribute("aria-expanded") === "true") return false;
  button.dataset.lateOfferDraft = JSON.stringify(draft);
  try { button.click(); } finally { delete button.dataset.lateOfferDraft; }
  return true;
}

/** Open the normal equipment form with search and quantity only. */
export function openRentalAdditionDraft(button: HTMLElement, draft: unknown) {
  if (!validAdminGafferAdditionDraft(draft) || !(button instanceof HTMLButtonElement) ||
      button.disabled || button.getAttribute("aria-expanded") === "true") return false;
  button.dataset.additionDraft = JSON.stringify(draft);
  try { button.click(); } finally { delete button.dataset.additionDraft; }
  return true;
}
