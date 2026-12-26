const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const schema = read("convex/schema.ts");
assert.match(schema, /waitlistEntries: defineTable/);
assert.match(schema, /savedShootKits: defineTable/);
assert.match(schema, /pickupReminder24hSentAt/);
assert.match(schema, /productionBilling/);
assert.match(schema, /renterRole/);
assert.match(schema, /heardAboutUs/);
assert.match(schema, /onboardingCompletedAt/);

const billing = load("convex/productionBilling.ts");
const normalized = billing.normalizeProductionBilling({
  companyName: "  Northlight Ltd ",
  billingAddress: "  10 Dean Street, London ",
  poNumber: " PO-44 ",
  vatNumber: " GB123 ",
  accountsEmail: " Accounts@Example.com ",
});
assert.equal(normalized.companyName, "Northlight Ltd");
assert.equal(normalized.poNumber, "PO-44");
assert.equal(normalized.accountsEmail, "accounts@example.com");
assert.throws(() => billing.normalizeProductionBilling({ companyName: "", billingAddress: "somewhere long", poNumber: "1" }));

const invoice = read("src/lib/invoice/InvoiceDocument.tsx");
assert.match(invoice, /PO reference/);
assert.match(invoice, /VAT number/);
assert.match(invoice, /productionBilling/);
assert.match(read("convex/bookings.ts"), /productionBilling: b\.productionBilling/);

const waitlist = load("convex/waitlistEntries.ts");
assert.equal(waitlist.dedupeKey("A@Example.com", "FX3", 1, 2), "a@example.com|fx3|1|2");
const board = waitlist.aggregateDemand([
  { slug: "fx3", itemTitle: "FX3", startDate: 1, endDate: 2, status: "waiting" },
  { slug: "fx3", itemTitle: "FX3", startDate: 1, endDate: 2, status: "waiting" },
  { slug: "fx6", itemTitle: "FX6", startDate: 3, endDate: 4, status: "waiting" },
  { slug: "fx3", itemTitle: "FX3", startDate: 1, endDate: 2, status: "notified" },
]);
assert.equal(board[0].slug, "fx3");
assert.equal(board[0].count, 2);
const mail = waitlist.buildAvailabilityEmail({ slug: "sony-fx3", itemTitle: "Sony FX3", startDate: Date.UTC(2026, 0, 2), endDate: Date.UTC(2026, 0, 4) });
assert.match(mail.url, /\/gear\/sony-fx3\?start=2026-01-02&end=2026-01-04/);
assert.match(read("convex/crons.ts"), /waitlist-entries-notify/);
assert.match(read("convex/bookings.ts"), /internal\.waitlistEntries\.notifyAvailable/);
assert.match(read("src/components/booking/BookingPanel.tsx"), /Notify me if these dates open up/);
assert.match(read("src/components/admin/WaitlistDemandAdmin.tsx"), /Waitlist & Gear Demand/);

const reminder = load("convex/pickupReminder24h.ts");
const now = Date.UTC(2026, 5, 1, 12);
assert.equal(reminder.inPickupReminderWindow(now + 21 * 3600000, now), false);
assert.equal(reminder.inPickupReminderWindow(now + 22 * 3600000, now), true);
assert.equal(reminder.inPickupReminderWindow(now + 24 * 3600000, now), true);
assert.equal(reminder.inPickupReminderWindow(now + 26 * 3600000, now), true);
assert.equal(reminder.inPickupReminderWindow(now + 27 * 3600000, now), false);
const reminderMail = reminder.buildPickupReminderEmail({
  bookingId: "booking123",
  pickupLabel: "2 Jun at 10:00",
  verification: "Verified",
  items: ["Sony FX3"],
  essentials: [{ title: "V-mount battery", priceLabel: "£12.00" }],
});
assert.equal(reminderMail.subject, "Your kit is ready for tomorrow");
assert.match(reminderMail.html, /Running late \/ adjust slot/);
assert.match(reminderMail.html, /Forgot Essentials/);
assert.match(reminderMail.adjustUrl, /adjustSlot=1/);
assert.match(read("convex/pickupReminder24h.ts"), /pickupReminder24hSentAt/);
assert.match(read("convex/pickupReminder24h.ts"), /pickup_reminder_24h/);
assert.match(read("src/components/rentals/RentalConversation.tsx"), /Running late \/ adjust slot/);

const kits = read("convex/savedShootKits.ts");
assert.match(kits, /export const save/);
assert.match(kits, /export const rename/);
assert.match(kits, /export const remove/);
assert.match(kits, /export const byShareToken/);
assert.match(kits, /shareToken/);
assert.match(read("src/components/plans/SavedShootKits.tsx"), /Save as Shoot Kit/);
assert.match(read("src/components/plans/SavedShootKits.tsx"), /savedKit=/);
assert.match(read("src/app/cart/page.tsx"), /SharedKitLoader/);

const essentials = load("convex/forgotEssentials.ts");
const filtered = essentials.filterEssentials([{ listingId: "a" }, { listingId: "b" }], ["a"]);
assert.deepEqual(filtered.map((item) => item.listingId), ["b"]);
assert.equal(essentials.incrementalAddonPrice(12, 2, 1), 24);
assert.match(essentials.essentialsEmailLinks("book1"), /addons=1/);
assert.match(read("src/components/rentals/ForgotEssentialsStrip.tsx"), /Forgot Essentials\?/);
assert.match(read("src/app/checkout/success/page.tsx"), /PostBookingExtras/);

const onboarding = load("convex/renterOnboarding.ts");
assert.deepEqual(onboarding.normalizeOnboarding({ skip: true }), { skipped: true });
const answers = onboarding.normalizeOnboarding({ renterRole: "student", workType: "Documentary", heardAboutUs: "Instagram" });
assert.equal(answers.renterRole, "student");
assert.equal(onboarding.referralBreakdown([{ heardAboutUs: "Instagram" }, { heardAboutUs: "Instagram" }, { heardAboutUs: "Google Search" }])[0].source, "Instagram");
assert.match(read("src/components/account/RenterOnboardingCard.tsx"), /Skip for now/);

const account = read("src/app/account/page.tsx");
assert.match(account, /AccountHubTabs/);
assert.match(read("src/components/account/AccountHubTabs.tsx"), /Saved Kits & Details/);
assert.match(read("src/components/account/AccountHubTabs.tsx"), /tab/);
assert.match(account, /hubFromSearch/);

const pr = load("convex/pickupReminder24h.ts");
assert.equal(pr.pickupInstant({ lineItems: [{ start: Date.UTC(2027, 0, 15), end: Date.UTC(2027, 0, 15), pickupTime: "10:00" }] }), Date.UTC(2027, 0, 15, 10));
assert.equal(pr.pickupInstant({ lineItems: [{ start: Date.UTC(2027, 6, 15), end: Date.UTC(2027, 6, 15), pickupTime: "10:00" }] }), Date.UTC(2027, 6, 15, 9));
const prReminderMail = pr.buildPickupReminderEmail({ bookingId: "b1", pickupLabel: "x", verification: "Verified", items: ["FX3"], essentials: [{ title: "V-Mount Battery", priceLabel: "\u00a312.00" }] });
assert.match(prReminderMail.html, /V-Mount Battery/);
assert.match(read("src/components/rentals/RentalConversation.tsx"), /adjustSlot/);

console.log("dcw44 tests passed");
