# Active exchange authorization boundaries

- The renter-facing consent offer and acceptance require a valid account token, ownership of the booking and the matching active proposal. Checkout creation is public but starts through the same guarded ownership check.
- Stock mapping, local claims, manager dispatch, settlement preparation, checkout state, payment verification, compensation fencing and refund reconciliation are internal Convex functions. They must not be exposed as public endpoints.
- The manager stock bridge is an internal action; the manager's HTTP endpoint separately authenticates its shared secret and keeps active-exchange operations behind disabled feature gates.
- Manager handover and no-handover attestations require an owner session. They describe recorded observations, not proof that no future physical handover can occur.
- These boundaries and focused regressions do not qualify the unfinished exchange for release. Financial execution, compensation, stock release and the atomic booking split remain disabled pending end-to-end and race verification.
