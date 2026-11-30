# Paid rental without handover: closure audit

This is an implementation gap, not a deployed closure feature. A paid rental that never completes verification and never hands over equipment must not be labelled returned or cancelled, refunded, or sent a review invitation merely to remove it from an active list.

A future authoritative transaction must assemble bounded, fresh handover, finance and stock evidence itself and re-evaluate it atomically. An eligibility preflight is not a stock release, closure, authorization, or provider confirmation.

## Current boundaries

- `convex/schema.ts` permits `pending_payment`, `pending_verification`, `confirmed`, `active`, `returned`, and `cancelled` bookings. It has no distinct no-handover terminal state or recorded closure reason/time. The admin return control in `src/components/admin/RentalOrderTools.tsx` is not available for an ordinary pending-verification booking.
- `convex/rmv2_webhook.ts` acquires a paid pending-verification stock claim before mirroring the rental. Its terminal `releaseBooking` path only handles returned or cancelled bookings. The bridge and Rental Manager stock contract already recognize `verification_expired`, but this is not wired to a distinct website closure/mirror. Changing just the local status or reservation can leave a manager claim and calendar row inconsistent.
- `convex/bookings.ts` `markReturnedStatus` records a return, changes reservation statuses, invokes return-related integrations and can affect loyalty. It is not a no-handover close operation. `convex/checkout.ts` `markReturned` is also a financial settlement workflow, not a safe substitute.
- `shared/verificationProgress.ts` treats pending verification as open, subject to the time cutoff and possible override; a new terminal state must reject opening/reopening and prevent delayed Didit approvals or stock-confirmation retries from resurrecting the rental, without revoking an account's valid independent verification or preventing a future booking.
- `convex/lib/reviewEligibility.ts` requires a genuine pickup, completed verification and payment. The existing regression `scripts/test-review-follow-up.cjs` checks that no-pickup/unverified bookings cannot trigger admin, chat, mail, or retry review paths. A new closure must preserve those checks and also explicitly suppress other rental follow-ups.
- Verification-document retention in `convex/verificationRetentionReview.ts` recognizes returned and cancelled closure evidence. A new terminal state needs its actual closure timestamp integrated with 90-day retention and open-case holds; treating an unknown state as safely closed risks premature deletion.
- Money and credit records must remain unchanged. Pending or ambiguous checkout/stock/refund/claim operations require reconciliation, rather than inferring that a failed verification authorizes a refund, fee, capture, or release of account credit.

## Required implementation and proof

1. Introduce an explicit audited no-handover closure state and timestamp, with an admin-only, reasoned, idempotent confirmation that checks authoritative payment, complete rental-window expiry, no pickup or positive handover receipts, and absence of unresolved competing operations. Keep the booked value and all settlement decisions unchanged.
2. Design paired website and Rental Manager projections and a durable, revision-fenced `verification_expired` stock-release acknowledgement. Cover manager unavailability, response loss/replay, delayed older messages, already-converted claims, and a newer revision. Do not assert cross-system availability until acknowledgement.
3. Fence Didit webhooks, polling, queued approval, saved reuse, customer checkout access, reminders and review/email/push jobs against the terminal state. Retain a separately verified account's badge and permit a new rental.
4. Integrate the new closure timestamp into retention, case holds, customer/admin presentation, analytics, revenue and history without classifying it as a returned or refunded rental.
5. Exercise the real admin authorization boundary and an isolated two-app scenario with paid/no-pickup, pickup race, active override, provider replay, conflicting stock, lost manager acknowledgement, existing open cases, queued follow-ups and payment/credit assertions. Verify both applications and live provider configuration separately before release.
