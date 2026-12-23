# Offline reconciliation evidence

These read-only tools compare separately obtained, authorized exports. They do
not retrieve customer data, change bookings, change prices, or contact Stripe,
Hygglo or Rental Manager. Do not commit raw exports or credentials. Store
evidence in the approved restricted location, and use non-personal identifiers
in reports. A matching supplied set does not establish that the exports are
complete or that physical stock exists.

## Rental cash

Run `node scripts/reconcile-rental-provider-evidence.cjs <input.json>`.
The input contains:

- `scope`: `accountId`, `livemode`, and inclusive Unix-second `from` and
  `through` values. Obtain the provider account and mode from the same
  authenticated Stripe account used for the transaction export.
- `providerTransactions`: the provider's balance-transaction rows with
  `accountId`, `livemode`, `transactionId`, `created` in seconds,
  `currency`, signed `amount`, `fee`, `net`, `type`, `sourceId`,
  `paymentIntentId` and `evidenceState`. Preserve unclassified movements.
- `rentalAllocations`: independently verified rows with `accountId`,
  `livemode`, `transactionId`, `type`, `sourceId`, `paymentIntentId`,
  `bookingId`, `evidenceRef`, and positive integer `grossPence`,
  `rentalPence`, `nonRentalPence`. Gross must equal the sum of the two
  portions. Use signed rental/settlement evidence to separate refundable
  security, membership and other amounts. Credit redemption is not new cash.
- `exclusions`: independently verified non-rental movements with
  `accountId`, `livemode`, `transactionId`, `reason` and `evidenceRef`.
  Unclassified rows need investigation before exclusion.

The report groups only matched rental portions by the London month of the
balance transaction. Fees are checked for arithmetic and excluded from rental
cash. An unmatched row, duplicate, inconsistent source, missing evidence or
unknown movement produces a nonzero exit. The tool always reports
`canonicalCoverageEstablished: false`; an independent review must establish
complete provider pagination, canonical booking and credit coverage, and any
differences between provider transaction dates and the application's receipt
dates. A matching export is not a production adjustment.

## Physical stock

Run `node scripts/reconcile-stock-commitment-evidence.cjs <input.json>`.
Supply `coverage` with integer Unix-millisecond `start` and `end`, plus
`sources` entries for website, manager and hygglo, each with `complete` and
`evidenceRef`. Each `units` row needs `unitId`, `capacity` and an
`evidenceRef` for the owner-verified physical count. Each `commitments` row
needs `source`, a shared non-personal `bookingKey`, `unitId`, positive
integer `qty`, `start`, `end`, `state` and `evidenceRef`. Export only
authoritative bookings and paid pending verification, never unpaid baskets.
Windows are half-open and must be clipped to the coverage range. External
Hygglo commitments use `external_reserved`. Website and Manager rows must
match exactly to count once.

The report identifies mismatched mirrors, unknown units, duplicates and peak
overcommitment across sources. It always reports
`physicalInventoryEstablished: false`; the owner must verify physical
counts, exact kit components and complete source exports independently. The
FX3/Vespid dry-run planner can propose mappings after that review. It cannot
establish physical ownership or publish listings.

Synthetic examples and regression checks are in
`scripts/test-rental-provider-evidence-reconciliation.cjs` and
`scripts/test-stock-commitment-evidence-reconciliation.cjs`.
