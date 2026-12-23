/* Notifications only. Never cache account pages, documents, API responses or payments. */
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
function accountTarget(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin || url.username || url.password || url.pathname !== "/account" || url.hash !== "#chat") return null;
    const rental = url.searchParams.get("rental"), general = url.searchParams.get("conversation");
    if (rental === null && general === null ||
      [...url.searchParams.keys()].some(key => !["rental", "conversation"].includes(key)) ||
      url.searchParams.getAll("rental").length > 1 || url.searchParams.getAll("conversation").length > 1 ||
      rental !== null && (!/^[a-zA-Z0-9_-]{1,128}$/.test(rental) || general !== null) || general !== null && general !== "general") return null;
    return url;
  } catch { return null; }
}
const notificationCopy = {
  chat_message: {title:"New rental reply",body:"Open your rental chat."},
  team_reply: {title:"Your team replied",body:"Open your rental chat to read the reply."},
  gaffer_reply: {title:"Gaffer replied",body:"Open your rental chat to read the answer."},
  support_reply: {title:"Support replied",body:"Open your support chat."},
  verification_progress: {title:"Verification in progress",body:"Check your account for updates."},
  verification_approved: {title:"Verification passed",body:"Check your booking status."},
  verification_review: {title:"Team review",body:"We’ll update your rental chat."},
  verification_action: {title:"Verification action needed",body:"Continue in your account."},
  verification_declined: {title:"Verification needs attention",body:"Open your rental chat for next steps."},
  rental_action: {title:"Rental action",body:"Review your rental chat."},
  rental_update: {title:"Rental details updated",body:"Open your rental chat to see what changed."},
  account_update: {title:"New account update",body:"Open your account to read the latest update."},
  rental_request_approved: {title:"Rental request approved",body:"Open rental chat for next steps."},
  rental_request_declined: {title:"Rental request declined",body:"Open rental chat to see why."},
  rental_request_closed: {title:"Rental request closed",body:"This request won’t go ahead. See why in rental chat."},
  rental_cancelled: {title:"Rental cancelled",body:"See the cancellation details in your rental chat."},
  pickup_time_updated: {title:"Pickup time updated",body:"Open your rental chat for the new pickup time."},
  return_time_updated: {title:"Return time updated",body:"Open your rental chat for the new return time."},
  rental_dates_updated: {title:"Rental dates updated",body:"See the new dates and booking status in your rental chat."},
  booking_confirmed: {title:"Rental confirmed",body:"Open your rental chat for the handover details."},
  rental_on_hire: {title:"Your rental is on hire",body:"Open your rental chat for your current rental details."},
  refund_processing: {title:"Refund processing",body:"See the current refund status in your rental chat."},
  refund_confirmed: {title:"Refund confirmed",body:"See the payment provider’s confirmation in your rental chat."},
  refund_needs_review: {title:"Refund update",body:"The team is checking your refund. See details in rental chat."},
  security_refund_confirmed: {title:"Security refund confirmed",body:"See your return statement and refund details in rental chat."},
  security_refund_failed: {title:"Security refund needs attention",body:"The team is checking your security refund. See your rental chat."},
  return_statement_ready: {title:"Return statement ready",body:"Download it from your rental chat."},
  delivery_quote: {title:"Delivery quote ready",body:"Review it in your rental chat."},
  delivery_payment: {title:"Confirm your delivery",body:"Pay from your rental chat."},
  delivery_confirmed: {title:"Delivery confirmed",body:"Your rental details are updated in chat."},
  delivery_quote_declined: {title:"Quote declined",body:"Your rental is unchanged. Open chat for options."},
  extension_options: {title:"Extension options",body:"Review dates and item availability in your rental chat."},
  extension_payment: {title:"Extension payment needed",body:"Pay in your rental chat to confirm the new dates."},
  extension_confirmed: {title:"Extension confirmed",body:"See your new return details in rental chat."},
  kit_change: {title:"Kit change update",body:"Review the items in your rental chat."},
  kit_change_unavailable: {title:"Kit change unavailable",body:"Your original kit is unchanged. Open chat for options."},
  kit_change_confirmed: {title:"Equipment change confirmed",body:"See the updated kit in your rental chat."},
  rental_price: {title:"Rental price proposal",body:"Review and accept in your rental chat."},
  credit_offer: {title:"Credit offer ready",body:"Review it in your rental chat."},
  payment_link: {title:"Rental link ready",body:"Open your rental chat to continue."},
  gear_recommendation: {title:"Gear suggestions",body:"See Gaffer’s picks in your chat."},
  checkout_kit: {title:"Kit ready to review",body:"Open the checkout link in your chat."},
  equipment_quote_ready: {title:"Equipment quote ready",body:"Review the quote in your rental chat."},
  equipment_payment_ready: {title:"Equipment payment ready",body:"Finish payment from your rental chat."},
  equipment_added: {title:"Equipment added",body:"See the updated kit in your rental chat."},
  review_invitation: {title:"Review your rental",body:"Share feedback in your rental chat."},
  pickup_reminder: {title:"Rental starting soon",body:"See your handover details in chat."},
  return_reminder: {title:"Return reminder",body:"Check your return details in chat."},
  rental_checkin: {title:"How is your rental going?",body:"Let us know in your rental chat."},
};
self.addEventListener("push", event => {
  let payload; try { payload = event.data?.json(); } catch { return; }
  const target = accountTarget(payload?.url); if (!target) return;
  const copy = Object.prototype.hasOwnProperty.call(notificationCopy, payload.notice) ? notificationCopy[payload.notice] : notificationCopy.account_update;
  event.waitUntil(self.registration.showNotification(copy.title, {
    body: copy.body,
    icon: "/db-cinema-logo-512.png", badge: "/db-cinema-logo.png", tag: String(payload.tag || "dbc-renter-update").slice(0,160), data: {url:target.href},
  }));
});
self.addEventListener("notificationclick", event => {
  const target = accountTarget(event.notification.data?.url); if (!target) { event.notification.close(); return; }
  event.waitUntil((async () => {
    let windows = [];
    try { windows = await self.clients.matchAll({type:"window",includeUncontrolled:true}); } catch {}
    const accounts = windows.flatMap(client => {
      try {
        const url = new URL(client.url);
        return url.origin === target.origin && url.pathname === "/account" ? [{client, exact:url.href === target.href}] : [];
      } catch { return []; }
    }).sort((left,right) => Number(right.exact)-Number(left.exact) || Number(!!right.client.focused)-Number(!!left.client.focused));
    for (const {client} of accounts) {
      try {
        if (typeof MessageChannel !== "function") continue;
        const channel = new MessageChannel();
        let timer;
        let accepted;
        try {
          accepted = await new Promise(resolve => {
            timer = setTimeout(() => resolve(false), 750);
            channel.port1.onmessage = event => resolve(event.data?.queued === true);
            client.postMessage({type:"dbc:queue-renter-conversation",url:target.href}, [channel.port2]);
          });
        } finally {
          clearTimeout(timer);
          channel.port1.close();
        }
        if (accepted) { try { await client.focus(); event.notification.close(); return; } catch {} }
      } catch {}
    }
    try {
      const opened = await self.clients.openWindow(target.href);
      if (opened) { event.notification.close(); return opened; }
    } catch {}
    for (const {client} of accounts) {
      try { return await client.focus(); } catch {}
    }
  })());
});
