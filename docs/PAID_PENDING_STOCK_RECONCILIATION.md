# Paid pending stock reconciliation

## Observed failure

An existing paid booking was moved to a new date window after Rental Manager had already created its stock claim for the original window. The website now projects the new dates while Manager retains the old claim. Retrying acquisition with the same request ID and a different allocation fingerprint is correctly rejected. Payment evidence and matching physical item IDs alone cannot authorize changing the existing claim.

## Safe recovery design

The normal date-transfer flow in `rentalOperations.ts` requires the source booking and its stock receipt to be synchronized before staging a change. It cannot safely be reused by setting the delivered revision or overwriting the old receipt. An already-diverged booking needs a distinct, jointly supported recovery operation.

1. Read the original Manager claim, including its canonical request, request ID, revision, payment and checkout identities, exact physical item quantities and date windows. Read the current website booking, paid evidence, inventory reservations and revision. Require exact identity and payment matches, an eligible paid pending-verification booking, unchanged signed items and a proven date-only difference. Fail closed on missing evidence, unexpected custody, active operations or ambiguity.
2. Stage a durable operation with immutable source and target snapshots, an idempotency key and a compare-and-swap revision. Check the target against both authoritative stock systems. Manager must atomically validate capacity while excluding only this booking’s proven source claim, and reserve the target before releasing the source. Never release unrelated claims or change payment amounts.
3. Use the existing date-transfer prepare, commit and abort pattern with an explicitly versioned recovery contract on both services. Require receipts bound to the operation, source and target fingerprints, booking, payment and revisions. Recover a lost response by reading the same operation’s receipt. Reject stale or altered replays. Preserve the source hold until the new hold is proven.
4. Finalize website reservations and the checkout claim only after the matching Manager receipt is verified. Keep the booking pending verification until Didit approval and all normal confirmation checks pass. Resolve the sync alert only after the actual delivered receipt matches the target revision. Escalate unresolved conflicts without changing the booking or releasing stock.

## Required tests

Exercise matching and mismatched booking, payment, checkout and physical allocations, overlapping stock conflicts, stale revisions, changed snapshots, lost responses, duplicate retries and altered replays. Verify abort preserves the source and commit leaves exactly one effective claim. Include an end-to-end test against compatible versions of both services before enabling recovery.

## Current limitation

The deployed Manager acquisition endpoint rejects a changed fingerprint for the existing request ID. The normal date-transfer endpoint expects synchronized source state. The live Manager claim uses an older stored request representation, so the recovery contract and its migration require coordinated Manager and website work. No live claim or booking was changed during this investigation. The transport regression in `scripts/test-shared-stock-transport.cjs` covers rejection of the changed allocation receipt.

## Local implementation

The website exposes an admin-only recovery action, gated by `DBCINEMA_PAID_DATE_RECOVERY_ENABLED`. The action inspects the Manager claim using the authenticated shared-stock connection, then stages a version 4 transfer only when the paid booking, checkout claim, physical inventory and old Manager claim all match. Both systems validate capacity before committing. The existing website reservation is retained throughout. A matching receipt updates the checkout claim and delivered revision, then normal verification and confirmation checks run. Recovery does not send a date-change notification or change the cancellation-policy start.

Legacy Manager acquisitions may lack a stored payment identity. For those claims, recovery requires the exact canonical acquisition request fingerprint returned by Manager, the original booking request ID, the matching booking execution key, the original mirrored revision and exact source physical windows. The website independently verifies the executed checkout claim against the paid session and payment intent. The authenticated website supplies the payment evidence for the upgraded claim. If any evidence is absent or mismatched, recovery stops for investigation.

Deploy compatible website and Manager versions together before enabling the flag. Existing shared-stock and date-transfer configuration is also required. Local tests cover legacy claim recovery, conflicting capacity, abort and replay. No production recovery has been performed by this implementation.

Run the paired contract test with `SYNTHETIC_MANAGER_REPO=<compatible Manager checkout> node scripts/test-paid-date-recovery-contract.cjs`. It passes actual website-generated inspection and transfer payloads through the Manager inspection and upsert handlers using isolated in-memory storage. It does not exercise deployed HTTP, credentials or production data.
