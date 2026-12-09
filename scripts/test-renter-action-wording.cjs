const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = (name) => fs.readFileSync(path.join(__dirname, "../src/components/account", name), "utf8");
const tile = source("BookingTile.tsx");
assert.match(tile, /useAction\(api\.checkout\.cancelUnpaidByCustomer\)/);
assert.match(tile, /onClick=\{abort\}[^\n]*Cancel unpaid checkout/);
assert.doesNotMatch(tile, /Remove draft/);
assert.doesNotMatch(tile, /Rental chat & requests/);
assert.match(tile, /!isHistory && booking\.lineItems\.length > 0/);

const cancellation = source("CancelButton.tsx");
assert.match(cancellation, /Review cancellation options in chat/);
assert.match(cancellation, /#chat/);
assert.match(cancellation, /"confirmed", "pending_verification"/);
assert.doesNotMatch(cancellation, /"pending_payment"/);

assert.match(source("LateFeeApproval.tsx"), /Approve late charge with your bank/);
assert.match(source("HoldRenewal.tsx"), /Approve replacement hold with your bank/);
const rentalSource = (name) => fs.readFileSync(path.join(__dirname, "../src/components/rentals", name), "utf8");
const conversation = rentalSource("RentalConversation.tsx");
assert.match(conversation, /renterActionButtonLabel\(renterAction\.kind, renterAction\.handoverKind\)/);
assert.match(conversation, /View cancellation options/);
assert.match(conversation, /Review refund options/);
assert.match(conversation, /Choose a pickup time/);
assert.match(conversation, /Choose a return time/);
assert.doesNotMatch(rentalSource("RenterRentalTools.tsx"), /requestActionMobileLabel/);
assert.match(rentalSource("RenterRentalTools.tsx"), /Ask to move all rental dates/);
assert.match(rentalSource("RenterRentalTools.tsx"), /Items moving to the new dates/);
assert.match(rentalSource("RenterRentalTools.tsx"), /New rental start date · all items move together/);
assert.match(rentalSource("RenterRentalTools.tsx"), /Ask to change booked items/);
assert.match(rentalSource("RenterRentalTools.tsx"), /mode === "cancel" && !canCancel\)\) && detail\.trim\(\)\.length < 5/);
assert.match(rentalSource("RenterRentalTools.tsx"), /Why do you need to cancel\?<textarea/);
assert.match(rentalSource("RentalKit.tsx"), /group-open:hidden">Show items/);
assert.match(rentalSource("RentalKit.tsx"), /group-open:inline">Hide items/);
console.log("Renter action wording distinguishes cancellation, chat and bank approval.");
