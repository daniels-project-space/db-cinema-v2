/* No fetch handler or page caching: this worker only delivers owner notifications. */
self.addEventListener("install", event => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", event => { event.waitUntil(self.clients.claim()); });
const notificationCopy = {
  message: { title: "New renter message", body: "Open the renter chat to read and reply." },
  request_dates: { title: "Rental date change requested", body: "Review the new dates and check availability." },
  request_items: { title: "Equipment change requested", body: "Review the requested kit and check stock." },
  request_extension: { title: "Rental extension requested", body: "Check availability through the new return date." },
  request_cancellation: { title: "Cancellation requested", body: "Review the timing and available refund outcome." },
  request_time: { title: "Pickup or return time change requested", body: "Review the requested pickup or return time." },
  request_refund: { title: "Refund review requested", body: "Check the request against the rental terms." },
  request_delivery: { title: "Delivery quote requested", body: "Price the requested route and dates." },
  request_equipment_estimate: { title: "Equipment estimate requested", body: "Review the request and reply in chat." },
  request_equipment_replacement: { title: "Equipment replacement requested", body: "Review the collected item in the rental chat." },
  request_equipment_enquiry: { title: "Equipment enquiry", body: "Review the requested items in rental chat." },
  team_request: { title: "Renter needs the team", body: "Reply in the renter chat; the request is waiting." },
  conversation: { title: "Conversation update", body: "See what Gaffer handled or handed over." },
  conversation_attention: { title: "Chat needs attention", body: "Check the chat and retry or take over if needed." },
  verification_action: { title: "Verification needs attention", body: "Open Verification to see what needs review before pickup." },
  verification_documents: { title: "Verification documents need attention", body: "Open Verification to see which checks need action." },
  verification_contact_email: { title: "Verification needs a contact email", body: "Check the rental’s contact details to resume verification." },
  verification_after_cutoff: { title: "Didit approved after cutoff", body: "Review the rental before allowing late verification." },
  verification_approval_date: { title: "Verification approval date missing", body: "Check the Didit decision before allowing handover." },
  verification_update: { title: "Verification update", body: "Check the rental’s current verification status." },
  account_match: { title: "Possible account match", body: "Compare records manually; the match does not block the rental." },
  case_history: { title: "Rental case history needs review", body: "Open the linked rental and compare the customer’s case history. No booking is blocked automatically." },
  payment_received: { title: "Payment received", body: "Check the rental’s confirmation status and payment record." },
  paid_rental_confirmed: { title: "Paid rental confirmed", body: "Open the rental for pickup or delivery details." },
  paid_rental_handover_check: { title: "Paid rental needs a handover check", body: "Check verification and stock in the rental before handover." },
  paid_rental_on_hire: { title: "Paid rental is on hire", body: "Open the rental for the current return details." },
  rental_attention: { title: "Rental needs attention", body: "Open the rental to see the blocked step and next action." },
  reminder_details: { title: "Rental reminders need details", body: "Check the kit and the pickup and return times." },
  reminder_chat: { title: "Rental chat reminder failed", body: "Open the rental chat to follow up with the renter." },
  reminder_email: { title: "Rental email reminder failed", body: "Open the rental to check handover details before following up." },
  cancellation_update: { title: "Cancellation update", body: "Check the refund and stock-release status." },
  cancellation_refund_approval: { title: "Cancellation refund awaits approval", body: "Open the rental to review the refund in Stripe." },
  cancellation_refund_attention: { title: "Cancellation refund needs review", body: "Open the rental to check the original refund." },
  cancellation_hold_attention: { title: "Cancelled rental has a card hold to check", body: "Open the rental to check whether the hold was released." },
  checkout_open_failed: { title: "Checkout could not open", body: "Check Stripe for an existing session before advising a retry." },
  checkout_multiple_failures: { title: "Multiple checkouts could not open", body: "Check payment service status and pending rentals." },
  saved_card_setup: { title: "Saved card needs checking", body: "Payment is recorded. Confirm the saved card before handover." },
  paid_confirmation: { title: "Paid rental still unconfirmed", body: "Verification passed. Open the rental to check why confirmation is pending." },
  payment_attention: { title: "Payment needs attention", body: "Open the invoice or payment record to resolve it." },
  refund_attention: { title: "Refund needs attention", body: "Check whether Stripe needs approval or a retry." },
  return_refund_approval: { title: "Return refund awaits approval", body: "Open the rental’s refund status to review it in Stripe." },
  return_refund_failed: { title: "Return refund failed", body: "Check the original payment and refund in Stripe before retrying." },
  dispute_update: { title: "Payment dispute update", body: "Review the response deadline in Stripe." },
  email_attention: { title: "Email needs attention", body: "Open Email to review the message or delivery issue." },
  email_update: { title: "Email update", body: "Check delivery status and the chat link in Email." },
  team_update: { title: "Team update", body: "Open Admin to view the latest status." },
};
const safeTitles = {
  rental_attention: new Set(["Equipment refund failed", "Rental Manager sync is delayed", "Rental Manager sync needs attention"]),
  payment_received: new Set(["Booking payment received"]),
  reminder_chat: new Set(["Pickup reminder needs attention", "Return reminder needs attention", "Mid-rental check-in needs attention"]),
  reminder_email: new Set(["Pickup email reminder needs attention", "Return email reminder needs attention"]),
};
const safeTitleBodies = {
  "Equipment refund failed": "Open the rental to review the failed refund and next step.",
  "Rental Manager sync is delayed": "Automatic retries continue. Open the rental to check the latest sync status.",
  "Rental Manager sync needs attention": "Open the rental and retry or reconcile the latest update.",
};
self.addEventListener("push", event => {
  let payload = {};
  try { payload = event.data?.json() ?? {}; } catch {}
  const copy = Object.prototype.hasOwnProperty.call(notificationCopy, payload.notice) ? notificationCopy[payload.notice] : notificationCopy.team_update;
  const suppliedTitle = typeof payload.title === "string" ? payload.title.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
  const title = safeTitles[payload.notice]?.has(suppliedTitle) ? suppliedTitle : copy.title;
  const body = (safeTitles[payload.notice]?.has(suppliedTitle) ? safeTitleBodies[suppliedTitle] : undefined) ?? copy.body;
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: "/db-cinema-logo-512.png", badge: "/db-cinema-logo.png",
    tag: payload.tag || "dbc-rental-message", data: { url: payload.url || "/admin#messages" },
  }));
});
self.addEventListener("notificationclick", event => {
  let target;
  try { target = new URL(event.notification.data?.url || "/admin#messages", self.location.origin); } catch { event.notification.close(); return; }
  if (target.origin !== self.location.origin || target.pathname !== "/admin") { event.notification.close(); return; }
  const rental = target.searchParams.get("rental"), account = target.searchParams.get("account"), emailThread = target.searchParams.get("emailThread");
  if ([rental, account, emailThread].filter(Boolean).length > 1 || ["rental", "account", "emailThread"].some(key => target.searchParams.getAll(key).length > 1) ||
    [rental, account, emailThread].some(id => id !== null && !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) { event.notification.close(); return; }
  const action = target.searchParams.get("action");
  const message = target.searchParams.get("message");
  if (message !== null && (!(rental || emailThread) || target.hash !== "#messages" || action !== null ||
    target.searchParams.getAll("message").length !== 1 || !/^[a-zA-Z0-9_-]{1,128}$/.test(message))) {
    event.notification.close();
    return;
  }
  if (action !== null && (!rental || !/^[a-zA-Z0-9_-]{8,100}$/.test(rental) || target.hash ||
    target.searchParams.getAll("action").length !== 1 || !["record-pickup", "deposit-refund-status", "captured-refund-status", "manager-sync", "stock-review", "rental-access-email"].includes(action))) {
    event.notification.close();
    return;
  }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const owners = windows.filter(window => {
      try { const url = new URL(window.url); return url.origin === target.origin && url.pathname === "/admin"; } catch { return false; }
    }).sort((a, b) => Number(b.url === target.href) - Number(a.url === target.href) || Number(b.focused) - Number(a.focused));
    for (const window of owners.filter(window => window.url === target.href)) {
      try {
        window.postMessage({ type: "dbc:open-owner-conversation", url: target.href });
        const focused = await window.focus();
        event.notification.close();
        return focused;
      } catch { /* A window may close while the notification is being opened. */ }
    }
    try {
      const opened = await self.clients.openWindow(target.href);
      if (opened) event.notification.close();
      return opened;
    } catch { return undefined; }
  })());
});
