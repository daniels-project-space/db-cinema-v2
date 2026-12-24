# Basket storage lifecycle — not release-qualified

Do not merge or deploy this branch. It prototypes a shared promo persistence check for queued promo changes, basket replacement and paid-basket cleanup, while retaining the synchronous in-memory fallback. Synthetic browser checks cover failed promo writes and failed promo removal before replacement and paid cleanup. This does not make the legacy multi-key basket clear atomic.

A separate synthetic browser probe shows that paid cleanup can report success when writing the basket key fails. The basket, promo and membership are stored separately; a correct repair must retain or recover the pre-cleanup state across partial writes, retries, reloads and competing tabs without overwriting newer basket edits. A promo-only rollback or simply throwing after state has changed is insufficient. Verify the complete paid-return flow and both legacy and authoritative basket paths before release.

The focused CartProvider browser suite intentionally fails at the paid-basket write regression until this recovery is implemented. Run it normally for basket-write failure and with `DBC_PAID_CLEANUP_CASE=membership` for membership-removal failure; both reproduced a false successful cleanup with synthetic data. Additional probes are preserved outside this branch in the reconciliation workspace. No real payment was used.
