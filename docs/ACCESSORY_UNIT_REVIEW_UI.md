# Accessory unit review interface

`CheckoutAccessoryUnitReviews` is staged but deliberately not mounted in the current admin interface. The current admin passcode is not equivalent to the scoped admin identity required by the review API. No legacy-token fallback or live inventory write is provided.

To make this operational, first configure and validate the trusted Convex identity issuer and admin session/attestation flow described in `ADMIN_AUTH_SECURITY.md`, including the `settings:write` scope. Mount this component within the dedicated `AdminIdentityProvider` and authenticated Convex client only after that setup is complete. Deploy the reviewed backend and schema together, then verify permission failures, changed-unit rejection and the checkout quote/payment checks in an appropriate test environment. A staff member must review each actual physical unit individually; until a current review exists, its accessory discount eligibility is not established.
