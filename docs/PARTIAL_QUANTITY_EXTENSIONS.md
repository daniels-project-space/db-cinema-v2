# Partial-quantity extensions

Partial quantities within one booking line are not supported. Extension selection identifies complete line indexes, not units. A quantity-qualified chat request must receive clarification; do not infer that a subset is the entire line. An admin may select other complete lines, but cannot select part of a line. A subset of distinct line indexes is not the same as a subset of units on one line.

## Current lifecycle

- `rentalExtensionConversation` rejects quantity-qualified line selection. `gafferPreview` propagates that clarification before quoting.
- Renter quote/request and admin late quote/offer accept line indexes only. `quoteFor` prices and stock-checks the entire saved `qty` for each selected line. The server owns the price, benefit and booking fingerprint.
- Approval rechecks the booking, quote, benefits and stock, then holds the selected line's entire component quantity. Payment is bound to the approved request; settlement rechecks ownership and stock, consumes reserved credit if applicable, updates the whole selected line's end, rebuilds reservations and schedules downstream synchronisation. No chat preview itself changes dates or takes payment.

## Requirements before enabling a split

Implement and verify the complete lifecycle together; a standalone line split or client-side quantity field is not sufficient.

1. Freeze an authenticated request with the source line identity, selected quantity, exact base snapshot, dates, times and an idempotency key. Reject zero, fractional, excessive, ambiguous or stale quantities and unsupported legacy identities.
2. Atomically derive two uniquely identified lines and preserve source provenance and retired identity evidence. Define how existing handover receipts, signed agreement evidence, return inspections and case references continue to identify the original physical units; never rewrite historical evidence as if it were captured for new identities.
3. Conserve each original line's gross, discount, credit-source and card-funding pennies exactly, using deterministic remainder allocation and preserving the original checkout funding snapshots. Do not duplicate credit, earned benefits, refund entitlement, equipment value or exposure. Verify both new line identities against funding and valuation consumers.
4. Preserve verified per-unit component quantities and physical substitution provenance. A copied `physicalAllocation.id` violates the distinct-allocation invariant; any new allocation must be authorised against its original evidence, retain its correct pricing adjustments and replacement values, and prevent forged or duplicated allocations.
5. Quote only the requested quantity using authoritative pricing and benefits. Check the whole resulting basket against live stock, including overlapping windows and component quantities; reserve only the extended units without losing the original units' return window. Recheck at approval and settlement against the frozen request, stock, ownership and current operation locks.
6. Apply the split, line dates, reservations, funding and billing evidence atomically after approval and any required payment. Ensure cancellation, expiry, payment failure, replay, duplicate webhook, refund, reconciliation and concurrent booking/return/swap operations cannot double-charge, lose stock or partially apply a split.
7. Synchronise the split identities and actual component quantities and windows to Rental Manager and calendar; confirm downstream readers, reminders, return/late-charge flows, review eligibility, invoices and admin/renter chat cards use the correct lines and dates.
8. Cover renter and admin entry points, tampered quantities and identities, uneven penny allocations, original credit/card combinations, substitutions, existing handover records, stock races, idempotent retries, approval/payment failures, refund/recovery and remote synchronisation with real-handler and end-to-end tests before exposing controls.

The current fence is exercised by `scripts/test-rental-extensions.cjs` and `scripts/test-gaffer-extension-conversation.cjs`. These tests do not establish support for splitting; they establish that quantity-qualified chat cannot produce a quote and that invalid fractional line indexes cannot create a request or stock hold.
