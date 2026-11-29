# Immutable Didit approval migration

Status: design only. Proposed-date renewal and source-level rollout remain disabled.

## Current expiry limitation

The expiry sweep formerly cleared an expired pending source booking's Didit session even when other rentals depended on it. That made `assertVerificationArchive` unable to resolve their old archive. The local safety precondition now keeps the old session while any reused rental or retained link exists, clears the expired account badge, and alerts the team. Session replacement is fenced at claim and bind. `scripts/test-verification-expiry-pagination.cjs` checks that the active rental's archived documents remain accessible. This deliberately blocks self-service renewal of the linked source until exact session-bound migration is complete; it does not reserve a replacement session or imply that the migration is implemented.

Fencing the expiry sweep alone is insufficient: `bookings.setDiditSession` can independently replace the source session, and `applyStoredVerificationReuse` can create a dependent concurrently. A migration must atomically fence new reuse and source-session replacement before paging, persist a bounded cursor and source revision, verify each dependent's original account, timestamp, session and archive, and resume safely after interruption. The source may be reset only after every affected dependent has an exact archive-specific retention link; a changed provider event or owner must invalidate the in-flight migration. Existing source-booking retention links alone do not identify a particular session.

## Identity and authority

Create a server-owned approval identity for each Didit session. Its account, original booking, provider session, decision time, approved checks, archive ID and archive generation must never be changed after insertion. Preserve existing booking-based source references until their consumers and retention links migrate; do not replace the original booking's Didit session or approval timestamp to promote a newer verification.

Maintain the latest provider observation separately for each approval identity. Each distinct signed event advances a monotonic revision, atomically marks the identity pending, and invalidates qualification before any asynchronous work. A fresh provider decision may clear pending only with the same identity, session and event revision. A late event or retry must not clear a newer pending revision. Approval, manual review, decline and revocation affect only the matching identity.

The account's current 90-day badge should point to an approval identity, while every rental that reuses it retains its own immutable identity reference. Expiry is exactly 90 days from that identity's confirmed approval and must cover the rental's pickup. Existing rentals must retain their originally linked identity even when the account acquires a newer badge. Existing started rentals retain their established handover policy.

## Archive and retention

Bind each identity to one archive for the same account, source booking and Didit session. A shared authorization boundary must require complete, readable and retained identity and address documents, and bind the archive generation and proof revision to the identity. New rental-to-approval links must also retain the exact archive, rather than relying solely on a mutable source-booking link. Cases and rental closure must continue to extend retention. Deletion, ownership changes, stale proof, unavailable bytes or a mismatched session must fail closed.

## Migration sequence

1. Inventory all writers and readers of account badges, booking reuse, provider status, archive readiness, retention and admin documents. Introduce a versioned dual-read contract; old rows keep the current booking-based path until individually migrated.
2. Materialize an identity only from a verified, uniquely owned legacy source with a matching readable archive. Create its state and exact archive-retention links transactionally. Bind a dependent only if its existing timestamp, account and source all match. Never manufacture missing evidence.
3. Migrate event routing and reconciliation to the identity's session and revision, including duplicate events, timestamp conflicts, revoked ownership and worker retries. During rollout, both old and new readers must fail closed for pending or conflicting state.
4. Route all handover, invoice, chat, Gaffer, reminder, push, quote, adjustment, stock and admin readers through the shared contract. Preserve paid/refund recovery paths and existing rental stock. Do not infer provider state from an account badge.
5. Promote proposed-date approval in a single transaction only after a fresh provider decision, current revision, exact immutable proposal snapshot, verified account ownership, complete archive and fresh proof all match. Insert the new identity, its state and retention links, then update the account badge without changing the original booking or old dependent identities. Do not apply a date change or reserve a new date in promotion.

## Required qualification

Before either flag is enabled, test actual handlers with concurrent event and promotion races; old and new dependent rentals; archive proof expiry and deletion; ownership changes; replay and retries; approval, review and decline; and all reader entry points. Explicitly reconcile previously issued Stripe sessions and payment-versus-expiration races through each operation's existing paid/refund path; do not release locks on an unknown provider outcome. Verify the complete flow in a Didit sandbox with test documents, then independently audit it. This document does not authorize production rollout.
