# Stripe checkout line limits: remaining work

Stripe's [Checkout Session create reference](https://docs.stripe.com/api/checkout/sessions/create) limits payment-mode sessions to 100 line items and subscription-mode sessions to 20 one-time and 20 recurring line items. Rental checkout can add delivery groups, a same-day fee and a refundable deposit in addition to rental items. A membership selected at checkout creates a subscription session, so its one-time limit is particularly relevant.

The local candidate checks the actual positive one-time allocations before creating a new pending booking or stock holds. It also avoids offering membership when its quote would exceed the subscription limit. This prevents a provider rejection after reservation, but does not make every otherwise-valid 100-item basket representable.

## Accounting trace

- Booking creation records individual checkout funding in `checkoutLineFunding`; a confirmed payment creates `itemPaymentLedger` entries keyed to each booking line and the PaymentIntent. Item-specific refund caps in `convex/rentalOperations.ts` use that ledger.
- DB Cinema's invoice snapshot uses booking-derived billing lines, independently of Stripe Checkout's displayed line items.
- Subscription credit and membership credit-note reconciliation identify the recurring Stripe invoice line using its subscription item; rental amounts must never be mistaken for membership fees or credited twice.

## Why consolidation is not yet enabled

Combining distinct rental charges into a generic Stripe line could preserve the PaymentIntent total and the site's booking ledger, but it would change Stripe's customer-facing subscription invoice and its ability to identify a particular rental item for an invoice credit note. The application has no persisted mapping from a consolidated Stripe invoice line to the separate rental items, and there is no verified contract for item-level Stripe credit notes against such a group. Matching identical titles and net prices as a quantity could preserve the visible detail for identical lines, but cannot solve a basket of distinct items or delivery groups.

Do not remove the early limit check until a representation is designed and tested through the exact payment and subscription paths. Verify in a Stripe sandbox that: line totals equal the accepted quote to the penny; checkout, the DB Cinema invoice and any Stripe invoice describe the grouping clearly; item-specific partial refunds remain bounded by the correct funding ledger; membership paid-credit awards and reversals exclude rental refunds; delivery, fees, discounts, credits and deposits retain their own treatment; retries and webhook replays do not duplicate funds or credits. Confirm any Stripe-side credit-note workflow or document and enforce its supported limitations. Do not use real customer payments for this validation.
