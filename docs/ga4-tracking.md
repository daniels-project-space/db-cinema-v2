# GA4 tracking

Public measurement ID: `G-VX7TEF8207`. The site reads `NEXT_PUBLIC_GA_MEASUREMENT_ID` and falls back to that ID when the variable is empty or not a `G-` id. The ID is public. Do not put secrets in it.

The tag is loaded from the root layout, beside the existing first-party `AnalyticsTracker`. That Convex tracker is unchanged. GA is not loaded for `/admin` routes, and the event helper does not send hits from those paths.

Mark **purchase** and **generate_lead** as key events in the GA4 admin. This change does not update the GA4 property.

## Consent

Before `gtag.js` loads, the bootstrap script sets Consent Mode v2 to denied for `ad_storage`, `ad_user_data`, `ad_personalization` and `analytics_storage`.

The cookie banner offers **Accept all** and **Reject**. The choice is stored in `localStorage` under `dbc_ga_consent` and sent with `gtag('consent','update',…)`. **Cookie settings** in the footer opens the banner again. The banner links to `/legal/privacy`, which includes a cookies and analytics section.

`src/lib/analytics.ts` sends events only when `gtag` exists and the stored choice is granted. A missing tag or a denied choice is a no-op. Hits are not queued for later.

## DebugView

Add `?debug_mode=1` to a public URL, or set `NEXT_PUBLIC_GA_DEBUG=true` at build time. Either one sends `debug_mode: true` on the config and on later events. The query flag is remembered in `sessionStorage` for the tab, so a Stripe return to `/checkout/success` can still show in DebugView.

In GA4, open Admin → Data display → DebugView. Confirm the device after accepting cookies. A denied choice should show the consent default and should not show these events.

## Events

Currency is GBP. Ecommerce items use `item_id`, `item_name`, `price` and `quantity`. `rental_days` is an item-scoped custom parameter when the rental length is known.

| Event | When it fires | Parameters |
| --- | --- | --- |
| `page_view` | Public route changes, including the first page after consent is granted | `page_path`, `page_location`, `page_title`. Stored `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` and `gclid` are kept for the tab and attached as campaign fields / `gclid`. |
| `add_to_cart` | `CartProvider.add` when the line is actually added | `currency`, `value` (line total), `items` with `rental_days` |
| `begin_checkout` | Checkout page, once, when the server price quote is ready | `currency`, `value` (`combinedTotalDue`), `items` from that quote and the basket |
| `purchase` | `/checkout/success` after a paid rental booking, once per Stripe `session_id` | `transaction_id` (booking id, or the session id if the booking id is missing), `currency`, `value`, `items`. Value, currency and lines come from `bookings.verificationProgress` for that session. URL amounts are not used. |
| `generate_lead` | Successful gear-card interest (`form_name` `request`), gear-detail interest (`quote`), and the contact form after the Convex submit succeeds (`enquiry`) | `currency`, `form_name`, `form_id`. Gear leads also send an `items` entry with the daily rate. No lead value is sent, so the daily rate is not treated as revenue. |
| `contact_click` | Click on a `mailto:`, `tel:`, WhatsApp or social contact link, including the footer phone and email | `link_type` (`email`, `phone`, `whatsapp`, `social`), `link_url` |

`purchase` is skipped for membership-only, card-save, swap and rental-addition returns, because those screens do not load a new rental total. It is also skipped until the verified booking payload is available.

Purchase dedupe writes `dbc_ga_purchase:<session_id>` to both `sessionStorage` and `localStorage`, and keeps an in-memory guard so React strict mode cannot send the hit twice. A denied choice does not consume the dedupe key.

## Verify a hit

In the browser network log, filter for `google-analytics.com/g/collect` (or `analytics.google.com/g/collect`).

- `tid` is `G-VX7TEF8207` unless another measurement ID was set.
- `en` is the event name (`page_view`, `add_to_cart`, `begin_checkout`, `purchase`, `generate_lead`, `contact_click`).
- Purchase carries `ep.transaction_id`, `cu=GBP` and `epn.value`.
- Before Accept, consent is denied (`gcs=G100`, or the equivalent `gcd` denied state). After Accept, analytics storage is granted (`gcs=G111`).
