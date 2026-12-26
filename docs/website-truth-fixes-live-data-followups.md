# Website truth fixes: live data steps after deploy

Website branch `feat/dcw34-website-truth-fixes`. The code needs no migration. Nothing below has been run, and every step changes live data, so each one needs the owner's approval. Deploy this together with the matching Rental Manager change (`c6ca151a` on `feat/dcw34-cross-backend-truth-fixes`).

## Paid rentals still waiting on Didit
- After both deploys, re-send the 5 stuck bookings (suffixes 8m8t0e, 8me40d, 8m7njd, 8jbp4k, 8hm950) with the admin Rental Manager retry (`rmv2Delivery.retry`). Each retry queues one fresh revision.
- No manual step is needed for the 8-hourly poll. It now sends these rentals as full bookings with their stock windows, alongside the money-only fact. Rental Manager replaces its stock-review placeholder for the same revision.
- `rmv2SyncError` now keeps Rental Manager's answer after a colon, e.g. `paid_pending_stock_claim_unconfirmed:request_conflict`. Existing rows keep the plain code until their next delivery attempt.
- Revision churn: each booking's first queue after deploy bumps its revision once and records a fingerprint of what Rental Manager receives. Later queues with an unchanged fingerprint keep the revision. Expect one last bump per active booking, then the counter stays put.

## Sony FX3 (owner: 3 rentable, 4th retired or in repair)
- In Rental Manager, re-map these 5 `online_listings` from the A7S III item to the "Sony FX3" item:

  | Hygglo product | Website listing |
  |---|---|
  | 1093199 | jx778pkp9at3kkqda228sk86ts8k19cx |
  | 1021749 | jx7d0zpc6znw5z66658pydgzhx8k1yxb |
  | 1021745 | jx7etbtdmg5vh20e2fj52fekxx8k04zq |
  | 1025366 | jx7ednftm3d2pdp1vxsraf9x3h8k097f |
  | 1011875 | jx790ydg77hkrrjxvh8d7xpnyx8k1xwm |

  Until that is done, the website sync marks them `incomplete` with `reviewRequired` set. They are unbookable today anyway. The sync clears this automatically once the mapping names an FX3 unit.
- The Rental Manager `items` row "Sony FX3" still has `qty: 4`. Set it to 3, or keep 4 and record the 4th unit as in repair (see the Rental Manager follow-up note).
- 3 bookable FX3 kits still have `reviewRequired:true`, which comes from Rental Manager's inventory facts: jx789qcvxg2e3ra5kp8nq4cp298k06xx, jx7fh8v5sjm4ey2qcxgtz75mk98k0mew, jx7524mc4jncjcdsgkbe0cpk1s8k08z8. Review them in Rental Manager.

## DZOFilm Vespid (owner: owns the 5-lens set 16/25/50/75/125mm; 100mm single retired)
- Website listing jx78j1ws8571ejhxgcj08mw0gs8jzftc ("Vespid 100mm T2.1") is already marketing-only. A new automatic rule also keeps it marketing-only if its tag ever reverts to automatic.
- Retiring Hygglo listing 958208 "Vespid 100mm" (and the 6x set listing) happens in the owner's Hygglo account. This website does not do it.
- No Vespid listing on the website is bookable. After Rental Manager's set item is renamed and given its 5 lenses, clear the marketing-only tag on the set listing (in the Rental Manager tag or /admin catalogue) so the website can sell it.

## Sony 70-200 "f4 G" listing (owner: keep marketing-only)
- Listing jx7b5dkng8r9desvmcghaph94x8k016k (Hygglo 997656) is live as **bookable** at £20/day and mapped to the f/2.8 GM unit. A new automatic rule classifies it as marketing-only. That only takes effect if the listing's marketing source is automatic. If a Rental Manager or admin tag holds it at "rentable", set it to marketing-only in /admin catalogue (or the Rental Manager tag). Do not rename or delete it.

## Not changed, per the owner
- Exact 3-day/7-day pricing
- Open Rental Manager calendar queries
- Hygglo unpublish does not retire website listings
