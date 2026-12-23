# Active exchange downgrade protocol candidate

Standalone local design model. From the repository root, run
`node --test scripts/fixtures/active-exchange-downgrade-protocol-model/protocol.test.mjs`.
The tests use synthetic provider and transaction adapters and make no provider calls.
This fixture is not imported by the application and is not a deployable integration.

The website-side verifier reads every exact Stripe refund, PaymentIntent,
charge and merchant account using its own configured merchant credentials.
It signs a short-lived proof bound to the frozen request, consent, funding,
quote, handover, stock revision and refund sources. The Manager verifies that
proof inside its serialized stock transaction and produces a separately
authenticated conversion receipt. The website verifies that receipt and
rechecks its own current evidence before atomically applying the booking,
inventory, ledger, adjustment document and notification outbox.

Required integration work:
- Implement real adapters against both systems' transactions. The model's
  booleans are trusted adapter results, never request fields. Reuse the
  existing Manager coordinator lock, capacity calculation, claim and
  reservation checks. Ensure the actual resulting stock and booking
  revision agree across the protocol.
- Build a protected HTTP transport with distinct scoped credentials and
  key rotation. Do not expose a signing oracle or use a client-supplied
  context. The candidate uses separate HMAC keys for proof and conversion.
- Bind authenticated context to real recorded decision/consent/funding and
  exact physical handover. Validate original funding and any other refunds,
  payment disputes and charge changes. Handle missing evidence and provider
  errors as review. Select the configured merchant and mode server-side.
- Coordinate website staging and Manager conversion before the website
  commit, including durable recovery for lost responses and conflicting
  revisions. Never release stock on an unconfirmed refund or conversion.
  Existing positive-only apply code cannot be reused without adapting its
  accounting and invoice paths. Account-credit restoration and mixed
  funding require separate explicit handling and reconciliation.
- Implement real database/outbox atomicity, idempotency, provider retries,
  stale proof renewal, compensation and administrator review. Qualify against
  paired real handlers, concurrent stock writers, crash points and Stripe
  test-mode including two-person approvals. Keep all existing rollout gates
  disabled until qualification succeeds.

## Isolated Manager candidate

`manager-candidate.patch` is a review artifact for the Rental Manager
repository. It is not applied to that repository or imported by the website.
Its SHA-256 is
`7f8807c68bfb2f98eaee5b6d0e23eb687cc98c4d0ee5632c78ec6659843436b5`.

The baseline was the dirty working tree
`/root/worktrees/dbc-shared-stock-authority-20261108`, branch
`codex/dbc-shared-stock-authority-20261108`, at HEAD
`ac4add932e14e14f8a479e9f9c9012b4cb60f01c`. HEAD alone is insufficient.
The exact pre-patch file SHA-256 values were

| File | SHA-256 |
| --- | --- |
| `convex/sharedStockCoordinator.ts` | `a8feebfee674239a494b8cadb05083b158c6b2b3b378566cc4cbb916b096e171` |
| `convex/http.ts` | `45e44db2ec63fbd59dcfab3940b3a2a4e5472fd1da121098861ae075c78fa5c7` |
| `convex/sharedStockCoordinator.test.ts` | `51c9f0f039a619a038bffb1e80640b22855bef21d27b3b168bcd34c798241640` |
| `convex/activeExchangeProposalMirror.ts` | `4e1a494d296903eb0de87a7a5ef8b80fad6692570fd15129c77a79d0d9fe44a1` |
| `convex/schema.ts` | `7cea77f6f5045e2040f871b8c22779a8953ea9a2011b55b1b19f264e71a39312` |
| `convex/lib/activeExchangeDowngradeProof.ts` | absent |

Review and preserve all current work first. Verify those hashes and run
`patch --dry-run --batch -p1 < /absolute/path/to/manager-candidate.patch`
from an isolated copy of the exact baseline. Any differences require a
fresh review and merge. Do not apply to a dirty shared tree blindly.

The candidate adds a disabled-by-default conversion endpoint, signed proof
and receipt, exact stock and handover checks, and funding-bound decision and
execution receipts. It permits only a single disjoint line and a physical
handover at the scheduled time. It does not execute Stripe refunds, deploy,
or establish end-to-end production qualification. A separately implemented
website verifier and atomic, recoverable website application are required.
Keep the qualification gates disabled until paired integration and provider
test-mode qualification succeed. Use distinct protected server-side proof,
receipt and transport credentials and verify the configured merchant and
mode. Existing optional handover binding must remain off until separately
implemented on both sides.

In the isolated copy, `vitest run convex/sharedStockCoordinator.test.ts`
passed 42 tests, `tsc --noEmit` passed, and `graphify update .` completed
with a pre-existing data-file extraction warning. Tests cover signature
and funding tampering, stale revisions, stock risk, handover mismatch,
authenticated transport, changed refunds, replay after the booking advances,
and unrelated revisions retaining the stock claim. The actual website and
Manager proof helpers were also checked for signature interoperability.

The candidate also exposes a separately authenticated, read-only conversion
status endpoint. It verifies the signed conversion receipt, checks the current
claim, booking, mirror and available stock, then signs a ten-second snapshot.
It fails closed on drift or risk. The website must verify the snapshot and
its expiry before applying. This is a point-in-time check and cannot make
two independent databases atomic. A post-check race remains possible, so
production rollout requires a separately qualified fencing and recovery design.
The status capability and enable flag must remain disabled until qualification.
Tests include unauthorized requests, forged receipts, stock risk, unavailable
stock and original versus applied booking states.

## Paired handler qualification

Run from the website root

```sh
DBC_MANAGER_BASELINE=/absolute/path/to/exact/manager/baseline \
  node scripts/fixtures/active-exchange-downgrade-protocol-model/run-paired-qualification.cjs
```

The runner defaults to the baseline path recorded above. It verifies the
five source hashes and patch hash, copies only source files to a new temporary
directory, applies the patch there, runs the paired handlers, and removes the
temporary directory. It never writes to the shared Manager tree. The website
requires its normal installed TypeScript and Convex dependencies. A different
baseline is rejected for review.

The paired test runs real website and candidate Manager handlers against
separate in-memory stores. It covers the original-return attestation, stock
acquisition, physical handover, proposal mirror, funding-bound decision and
execution, website staging, signed refund proof, Manager conversion, lost
conversion response replay, receipt recording, signed status, rejection of
stock and booking drift, forged status rejection, website application,
application replay and post-sync status. It checks that application replay
creates no second refund record.

This is a local protocol test. Owner authorization, database transactions,
the successful Stripe refund and the website-to-Manager sync are simulated.
It does not test Stripe, real Convex schema enforcement or concurrent
transactions, email delivery, deployment or production configuration. All
qualification flags and credentials in the test are synthetic process-local
values. Production gates remain disabled.
