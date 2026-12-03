const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

let quoteCalls = 0;
setMock("react", {
  useEffect: effect => effect(),
  useState: initial => [initial, () => {}],
});
setMock("convex/react", {
  useAction: () => async () => {
    quoteCalls += 1;
    return { recommendations: [] };
  },
});
setMock("@/lib/dates", { rentalDayMs: value => Date.parse(`${value}T00:00:00.000Z`) });
setMock("./CartProvider", {
  useCart: () => ({
    items: [{ listingId: "listing-1", title: "Camera", start: "2030-01-01", end: "2030-01-01", total: 10, deposit: 50 }],
    membership: null,
    promo: null,
    setMembership: () => {},
  }),
});
setMock("../account/AccountProvider", { useAccount: () => ({ me: null, token: null }) });
setMock("./useLondonRentalDay", { useLondonRentalDay: () => "2030-01-01" });
setMock("../../../shared/membershipSelection", {
  accountPricingContext: () => null,
  shouldResetMembershipPreference: () => false,
  membershipOfferContext: () => "fixture",
  membershipRecommendationPreview: () => null,
});

const { useBasketPrice } = load("src/components/cart/useBasketPrice.ts");
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const paused = useBasketPrice(false);
  assert.equal(paused.quote, null);
  assert.equal(paused.loading, false);
  await wait(250);
  assert.equal(quoteCalls, 0, "paused carts must not request or retry a basket quote");

  const enabled = useBasketPrice(true);
  assert.equal(enabled.loading, true);
  await wait(250);
  assert.equal(quoteCalls, 1, "an open checkout must still obtain its authoritative quote");

  const cartPage = fs.readFileSync(path.join(__dirname, "../src/app/cart/page.tsx"), "utf8");
  const drawer = fs.readFileSync(path.join(__dirname, "../src/components/cart/CartDrawer.tsx"), "utf8");
  assert.match(cartPage, /useBasketPrice\(checkout\.enabled\)/, "cart page follows rental checkout readiness");
  assert.match(drawer, /useBasketPrice\(isOpen && checkout\.enabled\)/, "drawer follows rental checkout readiness");
  assert.match(cartPage, /CartThirdDayOffer[^>]+quoteEnabled=\{checkoutAvailable\}/, "cart duration offers stop quoting after the server reports paused checkout");
  assert.match(drawer, /CartThirdDayOffer[^>]+quoteEnabled=\{checkoutAvailable\}/, "drawer duration offers stop quoting after the server reports paused checkout");
  assert.match(cartPage, /CartItemDates item=\{it\} quoteEnabled=\{checkoutAvailable\}/, "cart date editor follows server and client checkout readiness");
  assert.match(drawer, /CartItemDates item=\{it\} quoteEnabled=\{checkoutAvailable\}/, "drawer date editor follows server and client checkout readiness");
  const checkoutPage = fs.readFileSync(path.join(__dirname, "../src/app/checkout/page.tsx"), "utf8");
  assert.match(checkoutPage, /NextAvailableRentalOptions lineIndices=\{unavailableLineIndices\} quoteEnabled=\{checkout\.enabled\}/, "next-available date shifts follow rental checkout readiness");
  for (const file of [
    "../src/components/cart/CartProvider.tsx",
    "../src/components/cart/CartItemDates.tsx",
    "../src/components/cart/CartItemTimes.tsx",
    "../src/components/cart/CartThirdDayOffer.tsx",
    "../src/components/checkout/NextAvailableRentalOptions.tsx",
  ]) {
    const source = fs.readFileSync(path.join(__dirname, file), "utf8");
    assert.match(source, /quoteWhileRentalCheckoutEnabled/, `${path.basename(file)} must share the fail-closed quote guard`);
  }
  console.log("PASS cart quote pause: paused cart surfaces make no quote call; enabled checkout still quotes.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
