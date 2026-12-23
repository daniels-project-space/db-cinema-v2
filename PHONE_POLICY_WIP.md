# Phone validation investigation — not release qualified

This branch explores an older uncommitted phone policy against current DB Cinema main. It is not safe to merge or deploy as written.

The focused fixture reproduces that current main admits all-zero or zero-prefixed international numbers, and the candidate rejects those while retaining the broader previous phone-shape predicate for model-text redaction. Checkout, direct booking, and replacement quote admission tests pass locally with synthetic input.

The stricter shared helper is also read while recovering account contacts and projecting invoices, while accepting and authorizing previously stored replacement offers, and before checkout retrieves a matching earlier payment attempt. Applying it unchanged may interrupt existing accepted offers or paid/unpaid retries created under the earlier policy. Analyze those paths and historical data; preserve already-authorized immutable retries without allowing a new request to bypass validation. Add focused replay, concurrent/idempotent reservation and failure-cleanup regressions before release. Separately verify account/admin/invoice behavior and that broad privacy redaction remains intact.

In particular, `checkoutAttempt` returns an existing attempt even when its input fingerprint does not match (`fingerprintMatches` is a separate field); prior existence alone cannot waive new validation. The direct booking path uses a separate agreement fingerprint and validates its basket lease and status before reuse. Replacement-offer acceptance and booking authorization are separate paths. Any migration must preserve those distinct checks and prove exact matching before admitting a historical retry.

No production data, payments, customer messages, or provider operations were used during this investigation. The original source checkout remains untouched.
