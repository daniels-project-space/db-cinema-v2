# Shared-stock test source provenance

The local integration harnesses do not all test the same Rental Manager implementation. A pass from one is not evidence that another candidate or a deployed Manager implements the same protocol.

| Harness | Manager source selection | Protocol under test |
| --- | --- | --- |
| `scripts/test-shared-stock-coordinator-protocol.cjs` | Pinned to `/root/worktrees/dbc-shared-stock-authority-20261108`; a different `SYNTHETIC_MANAGER_REPO` is rejected. | `convex/sharedStockCoordinator.ts` |
| `scripts/test-cross-app-stock-runtime.cjs` | Requires `SYNTHETIC_MANAGER_REPO` explicitly; no fallback selection. | `convex/dbcinema_shared_stock.ts` and its decline-release contract |
| `scripts/test-paid-pending-cross-app.cjs` | Requires `SYNTHETIC_MANAGER_REPO` explicitly. | The selected Manager's `convex/dbcinema_webhook.test.ts` |

At inspection on 28 November 2026, the cross-app runtime harness previously selected the first qualifying default candidate; that fallback has been removed because it could silently test the wrong checkout. The coordinator harness's pinned worktree did not have `convex/dbcinema_shared_stock.ts`. These observations do not establish which source was used in any earlier run.

The paired runtime harness prints each selected source path, Git commit, and SHA-256 digest of its copied runtime source before applying test-only adapters; it checks that the source before and after copying matches the copy. It also prints the post-adapter runtime digest and a digest of the harness and its fixture files. Symlinked source entries fail qualification. These digests cover source and test code, not installed dependencies or a guarantee that the source did not change and revert between reads. Dependencies are linked from the worktrees and remain unverified, as do the Convex runtime binary and any externally supplied CLI. This harness output alone therefore cannot qualify an immutable release snapshot. Record the command, output, dependency/runtime provenance and provider/configuration verification separately; keep shared-stock recovery experimental gates closed until the full cross-system safety contract and release checks pass.

## Paid pending-verification recovery gap

The first-import recovery protocol can reserve a paid, unverified booking on Manager, but does not yet have a proven path from that reservation to a reconciled booking after verification:

- Website `convex/stockRecoveryEvidence.ts:38` accepts a paid `pending_verification` booking; its evidence fingerprint at `:95` includes the booking status, verification state and stock windows. `convex/stockRecoveryPreflight.ts:59` stages the recovery, reserves Manager stock, records the receipt and acknowledges it, without authorizing release.
- `convex/rmv2_sync.ts:316` sends that recovery receipt only for `confirmed` or `active` bookings and requires the current evidence fingerprint to match the recorded one. A pending-to-approved transition changes evidence, so the pending receipt cannot simply be reused; a revision or reservation-state change can also invalidate it.
- In the inspected `/home/ubuntu/rental-manager-v2` candidate, `convex/sync_dbcinema_web.ts:173` maps pending verification to `pending_review`, but `convex/dbcinema_shared_stock.ts:711` requires a `confirmed` mirror and matching receipt before recovery conversion. `convex/stockRecoveryPreflight.ts:113` only prepares release; it does not resolve either quarantine fence.

The required protocol must preserve the Manager reservation throughout the transition, validate the newly approved booking and unchanged physical allocation against the recorded paid-pending reservation, bind a versioned successor receipt to both old and new evidence, and atomically convert to the corresponding Manager mirror before either system clears its fence. Cancellation, failed verification, changed equipment, lost responses and concurrent retries need explicit, idempotent outcomes that cannot release or duplicate stock. Both systems must then acknowledge the same revision and generation before normal availability resumes. This is a design requirement, not a claim that the transition or release is implemented. Test those paths against the exact paired Manager and website sources before considering the gates for release.
