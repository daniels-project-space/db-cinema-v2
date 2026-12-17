# DB Cinema chat message references

Six generated visual references for the renter chat. Each image shows three consecutive message states and uses the approved charcoal frosted-glass treatment with the custom aperture mark.

1. `01-booking-verification-confirmation.png` — paid-but-pending verification, Didit approval, then booking confirmation with private pickup details.
2. `02-verification-recovery.png` — a Didit document resubmission request, replacement processing, then approval with the 90-day pickup-validity rule.
3. `03-delivery-quote-terms.png` — quote summary, highlighted delivery-terms link, and renter acceptance. The displayed price is explicitly marked sample-only.
4. `04-extension-availability-payment.png` — extension request, item-level availability and original-return handling, then payment after team approval. Prices are marked sample-only.
5. `05-scheduled-reminders.png` — one-hour pickup reminder, halfway check-in, and one-hour return reminder with checklist.
6. `06-post-rental-review.png` — review invitation, native star-and-text form, and submission receipt.

These are design references, not runtime assets. Any illustrative price or availability state is labeled as a sample; they are not actual quote data. The content is based on the current flows in `RentalConversation`, `RentalVerificationMessageCard`, `AutomatedRentalMessageCard`, `RentalDeliveryQuoteApproval`, `GafferExtensionOfferCard`, `rentalChatReminders`, `reviewInvitations`, and `BookingReview`.

## Refined visual pass

The `*-v2.png` siblings are a second image-generation pass over all six message groups. They retain the three-message sequences and frosted-glass direction, make the verification timeline end at an explicit 90 days, clarify that DB Cinema does not set up equipment, and keep team approval before an extension payment. Prices are illustrative only. Product photos in generated references are visual examples; runtime cards must continue to render the selected listing's actual image from catalogue data.

The v2 filenames follow the message order above: `05-scheduled-reminders-v2.png` is the pickup/mid-rental/return sequence, and `06-post-rental-review-v2.png` is the invitation/form/receipt sequence.

## Listing photo provenance

References 01 and 04 show complete DB Cinema listing photos fitted inside the item frames. Each caption matches the listing contents; the photos are not cropped to remove lenses or kit contents.

- `Sony FX3 with 16–35mm GM Lens` — [DB Cinema listing 1029315](https://dbcinemarentals.com/gear/sony-fx3-fx-3-4k-camera-full-frame-a7siii-a7s-iii-mirrorless-1029315) · [listing photo](https://img.hygglo.com/products/274ac078-e211-4269-ab0e-c607b8cc8c28.png?cs=strip&fm=pjpg&q=70)
- `Sony 24–70mm GM + variable ND` — [listing photo](https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1048233/0.jpg)

Do not label the first photo as a body-only camera: it depicts the FX3 with its 16–35mm lens and included kit. A separately inspected FX3 photo for listing 1048258 depicts a 70–200mm lens kit, so it is not used as a body-only image.
