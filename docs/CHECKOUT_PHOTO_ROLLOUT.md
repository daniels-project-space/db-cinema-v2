# Checkout photo rollout

New checkout attempts require a profile photo. A signed-in account can reuse its verified, intact owned photo. Checkout-created accounts adopt their staged photo only after ownership of the email address is verified.

The current policy is unconditional: `CHECKOUT_PROFILE_PHOTO_REQUIRED=false` does not disable it and is not a rollback. Before any authorized release, verify payment-session retries, email verification, photo storage and adoption, and phone uploads in a provider sandbox. Do not deploy the backend separately from a compatible website that can collect the required photo. If a rollback is needed, use a previously verified compatible deployment; do not rely on the obsolete environment variable.

Already-created checkout sessions retain their original policy. An older open checkout without a session may need a refresh; test this path before release. Monitor failed checkout attempts and account-creation alerts after rollout.
