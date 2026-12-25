# Deposit refund retry reasons

A reviewed deposit refund retry records an operator reason and binds it to the request ID, original refund and cash-deposit or captured-hold path. The current review requires a reason. The backend validates and stores it in the same transaction that reserves the retry and rejects a different reason on replay. Existing returned-funds proof, authorization and settlement checks remain in force.

## Staged deployment

`DEPOSIT_REFUND_RETRY_REASON_ENFORCED` defaults off. Deploy the compatible backend first; old admin pages can continue to submit without a reason during this phase, and those entries have no fabricated reason. Deploy and verify the exact updated admin website next. Only then enable the flag and read it back; both the public action and shared reservation reject new reasonless retries when enabled. A matching retry already reserved by a legacy client can still resume without a reason, but a reason cannot be attached retroactively. After enforcement, an older open admin page must refresh to start a new retry and may show its existing generic error until refreshed. The flag can be turned off to restore old-client behavior if necessary; existing recorded reasons remain bound to their retries.

## Access and retention

Reasons are in the indexed `deposit_refund_retry_audit` table, not booking records. The finance-authorized status query reads at most 201 entries and refuses more than 200; the admin view filters cash and captured-hold histories. The table has no automatic expiry, like the existing financial-recovery history. Accounts with rental records already enter manual deletion review; that does not establish a legal retention period or a manual-erasure procedure for this table. Include these records in the organization's financial-record retention and deletion review.

## Validation

Controlled-provider tests cover cash and captured-hold retry, returned-funds proof, replays, flag changes during preparation and old-client behavior. Browser fixtures cover the review, uncertain retry and separate histories. A loopback-only OS-network-namespace fixture exercises a disposable real Convex backend with background sync and reminders stubbed; no Stripe calls are made. Complete CI, exact backend and website deployment checks, flag readback and production verification before considering the rollout complete. Do not execute a real refund merely to validate this change.
