const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

let quoteCalls = 0;
let enabledRef;
let effectCleanup = null;
let marketingOnly = true;
let dependencyAware = false;
let previousDependencies;
let stateful = false;
let stateIndex = 0;
const states = [];
let quoteFailure;
const scheduledCallbacks = [];
const originalSetTimeout = global.setTimeout;
const originalClearTimeout = global.clearTimeout;
global.setTimeout = callback => {
  scheduledCallbacks.push(callback);
  return scheduledCallbacks.length;
};
global.clearTimeout = () => {};
setMock("react", {
  useEffect: (effect, dependencies) => {
    if (dependencyAware && previousDependencies?.every((value, index) => Object.is(value, dependencies[index]))) return;
    previousDependencies = dependencies;
    effectCleanup?.();
    effectCleanup = effect() ?? null;
  },
  useState: initial => {
    if (!stateful) return [initial, () => {}];
    const index = stateIndex++;
    if (!(index in states)) states[index] = initial;
    return [states[index], next => {
      states[index] = typeof next === "function" ? next(states[index]) : next;
    }];
  },
  useRef: initial => enabledRef ??= { current: initial },
});
const priceQuote = async () => {
  quoteCalls += 1;
  if (quoteFailure) throw quoteFailure;
  return { recommendations: [] };
};
setMock("convex/react", { useAction: () => priceQuote });
setMock("@/lib/dates", { rentalDayMs: value => Date.parse(`${value}T00:00:00.000Z`) });
setMock("./CartProvider", {
  useCart: () => ({
    items: [{ listingId: "listing-1", title: "Camera", start: "2030-01-01", end: "2030-01-01", total: 10, deposit: 50, marketingOnly }],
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

(async () => {
  const paused = useBasketPrice(false);
  assert.equal(paused.quote, null);
  assert.equal(paused.loading, false);
  assert.equal(scheduledCallbacks.length, 0, "initially paused carts do not schedule quote work");
  assert.equal(quoteCalls, 0, "paused carts must not request or retry a basket quote");

  const enabled = useBasketPrice(true);
  assert.equal(enabled.loading, true);
  scheduledCallbacks.shift()();
  await Promise.resolve();
  assert.equal(quoteCalls, 1, "an open checkout must still obtain its authoritative quote");

  useBasketPrice(true);
  const staleDebouncedQuote = scheduledCallbacks.shift();
  useBasketPrice(false);
  staleDebouncedQuote();
  await Promise.resolve();
  assert.equal(quoteCalls, 1, "pausing before a dequeued debounce callback must suppress its stale quote request");

  dependencyAware = true;
  scheduledCallbacks.length = 0;
  useBasketPrice(true);
  useBasketPrice(true);
  assert.equal(scheduledCallbacks.length, 1, "An unchanged catalogue state does not request another quote");
  marketingOnly = false;
  useBasketPrice(true);
  assert.equal(scheduledCallbacks.length, 2, "A now-rentable listing requests a fresh quote for the same dates and total");
  scheduledCallbacks.pop()();
  await Promise.resolve();
  assert.equal(quoteCalls, 2);

  stateful = true;
  previousDependencies = undefined;
  scheduledCallbacks.length = 0;
  const render = () => { stateIndex = 0; return useBasketPrice(true); };
  const resolveQuote = async () => {
    scheduledCallbacks.shift()();
    for (let tick = 0; tick < 10; tick++) await Promise.resolve();
    scheduledCallbacks.length = 0;
    return render();
  };
  quoteFailure = { data: { code: "CHECKOUT_LISTING_UNAVAILABLE", lineIndices: [0] } };
  render();
  const unavailable = await resolveQuote();
  assert.deepEqual(unavailable.unavailableListingIndices, [0]);
  assert.equal(unavailable.retry, undefined, "Normal quote retry stays hidden for an unavailable listing");
  unavailable.refreshUnavailablePrice();
  const waiting = render();
  assert.deepEqual(waiting.unavailableListingIndices, [0], "Fresh stock proof does not clear the payment block before pricing succeeds");
  assert.equal(waiting.refreshUnavailablePrice, undefined, "A pending refresh cannot be scheduled again");
  quoteFailure = Error("Temporary fixture error");
  const failedRefresh = await resolveQuote();
  assert.deepEqual(failedRefresh.unavailableListingIndices, [0], "A transient price failure preserves the unavailable listing");
  failedRefresh.refreshUnavailablePrice();
  render();
  quoteFailure = null;
  const recovered = await resolveQuote();
  assert.deepEqual(recovered.unavailableListingIndices, []);
  assert.ok(recovered.quote, "An authoritative price clears the block without editing the basket");

  const cartPage = fs.readFileSync(path.join(__dirname, "../src/app/cart/page.tsx"), "utf8");
  const drawer = fs.readFileSync(path.join(__dirname, "../src/components/cart/CartDrawer.tsx"), "utf8");
  assert.match(cartPage, /useBasketPrice\(checkout\.enabled\)/, "cart page follows rental checkout readiness");
  assert.match(drawer, /useBasketPrice\(isOpen && checkout\.enabled\)/, "drawer follows rental checkout readiness");
  assert.match(cartPage, /CartThirdDayOffer[^>]+quoteEnabled=\{checkoutAvailable\}/, "cart duration offers stop quoting after the server reports paused checkout");
  assert.match(drawer, /CartThirdDayOffer[^>]+quoteEnabled=\{checkoutAvailable && !hasUnavailableListings\}/, "drawer duration offers require open checkout and a rentable basket");
  assert.match(cartPage, /CartItemDates item=\{it\} quoteEnabled=\{checkoutAvailable\}/, "cart date editor follows server and client checkout readiness");
  assert.match(drawer, /CartItemDates item=\{it\} quoteEnabled=\{checkoutAvailable\}/, "drawer date editor follows server and client checkout readiness");
  const checkoutPage = fs.readFileSync(path.join(__dirname, "../src/app/checkout/page.tsx"), "utf8");
  assert.match(checkoutPage, /NextAvailableRentalOptions lineIndices=\{unavailableLineIndices\} quoteEnabled=\{checkout\.enabled\}/, "next-available date shifts follow rental checkout readiness");
  assert.match(checkoutPage, /quoteWhileRentalCheckoutEnabled\(checkoutEnabledRef\.current,\s*\(\) =>\s*withActionDeadline\(getPriceQuote\(priceArgs\),/, "checkout's primary quote checks the latest readiness at dispatch");
  const basketPrice = fs.readFileSync(path.join(__dirname, "../src/components/cart/useBasketPrice.ts"), "utf8");
  assert.match(basketPrice, /quoteWhileRentalCheckoutEnabled\(enabledRef\.current,\s*\(\) =>\s*withActionDeadline\(priceQuote\(args\),/, "basket preview checks the latest readiness at dispatch");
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
  console.log("PASS cart quote pause: a pause during debounce suppresses stale quotes; enabled checkout still quotes.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  global.setTimeout = originalSetTimeout;
  global.clearTimeout = originalClearTimeout;
});
