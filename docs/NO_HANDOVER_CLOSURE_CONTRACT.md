# No-handover closure: implementation boundary

This is an implementation plan, not an enabled lifecycle. A paid rental that
passes its verification cutoff must not be represented as returned or
cancelled merely to release inventory. In particular, do not create a refund,
review request, return email, or a fictitious handover. The existing paid
booking and its payment history must remain visible.

The local candidate now includes the website preflight and finalization, Manager
allocation inspection and gated Manager release. The Manager release requires the same
pending revision, mirror, physical allocation and closure ID. It records
`no_handover_closed` on the mirror, removes its paid claim from inventory and
preserves financial amounts. Exact release retries return the same receipt.
The mirror's existing reporting status remains `pending_review`; its distinct
website outcome prevents future import from reopening it. Only a terminal
projection carrying the matched receipt is acknowledged at the same revision.
The isolated paired runtime recovered a lost Manager reply, finalized the
website state and verified that routine return, cancellation, refund and email
side effects were absent. Both production switches remain off. The staff
entry point and real operating procedure still need qualification.

## Current evidence

- `convex/schema.ts` has no terminal no-handover status. The
  `verification_expired` value in `scripts/test-rental-chat-reminders.cjs` is
  hypothetical and cannot currently be persisted.
- `convex/rmv2_webhook.ts` acquires a paid pending-verification claim before
  sending the booking to Rental Manager. Its recorded acknowledgement attests
  acquisition or conversion, not a no-handover release.
- Rental Manager's `convex/sync_dbcinema_web.ts` ignores unknown status values;
  mapping a new value there without a dedicated release receipt cannot prove
  that the paid claim and mirrored reservation have both stopped holding stock.
  Mapping to cancellation also misstates the event and can alter revenue.
- `convex/lib/reviewEligibility.ts` requires a real pickup and return; preserve
  this invariant for manual and scheduled follow-ups, including replay.

## Paired transition to implement

1. Add an authenticated, idempotent admin decision for this specific rental,
   with a recorded reason and a fresh booking snapshot. Require a paid pending
   booking, a known cutoff already passed, no successful handover, and no
   concurrent settlement, rental change, or valid manual late override. Fail
   closed on missing or conflicting evidence. Do not charge, refund, or issue
   credit. A separate explicit action must be needed to allow late verification
   before this decision; do not silently reverse a closure afterward.
2. Atomically record a closure-in-progress fence, its unique operation key,
   revision and exact immutable physical allocation. All verification start,
   reuse, provider callback, handover, review, reminder and rental-change entry
   points must respect the fence. Reconcile a provider approval timestamped
   before the cutoff rather than treating a delayed webhook as proof of a late
   approval. Account-wide approval and future rentals remain independent.
3. Extend the authenticated Manager protocol with a dedicated idempotent
   no-handover operation. Its receipt must bind the booking, closure operation,
   website revision and allocation fingerprint, and prove both the paid claim
   and any matching mirrored reservation no longer hold stock. The Manager
   must reject stale or conflicting revisions and must not release another
   booking's allocation. Preserve revenue and record a distinct outcome rather
   than claiming the equipment was returned or the renter cancelled.
4. Keep the local reservation and closure fence until the website records an
   exact valid Manager receipt. A timeout, lost reply, malformed response,
   missing claim or mirror, mismatched operation, or stale revision must not be
   treated as successful release. Retry idempotently and surface an actionable
   admin alert if reconciliation cannot prove both sides; do not report the
   closure as complete on an ordinary HTTP 200.
5. In one site transaction, validate the still-current fence and exact receipt,
   release only the covered local reservations, store the receipt, mark the
   distinct terminal outcome and queue the normal revisioned projection. Guard
   pending reminder/review/email workers at execution time. Ensure the bulk
   repair feed can reconcile this terminal outcome as well as event delivery.

## Required regressions before enabling

- Two-app synthetic runtime: paid pending claim and mirror, exact release,
  receipt loss and replay, duplicate calls, stale revisions, mismatched owner,
  fingerprint or allocation, Manager unavailable, and concurrent stock
  requests during each fence. Assert no transient double booking.
- Exercise the race with Didit approval, a valid pre-cutoff approval delivered
  late, admin override, handover and rental changes. No outcome may release
  stock or suppress a legitimate approval using stale evidence.
- Prove site and Manager agree after success; after any uncertain outcome the
  site remains fenced and inventory remains reserved. Verify no refund, charge,
  return record, review invitation or rental follow-up is created, including
  previously queued workers and replays. A later independent booking must still
  be able to begin its own verification.
- Exercise both webhook and periodic reconciliation, including a newer
  revision arriving before an older response. Test admin authorization,
  idempotency and presentation against real data shapes. Provider/live checks
  remain separate from synthetic tests and require a safe test environment.
