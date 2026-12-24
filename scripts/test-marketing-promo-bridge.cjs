const assert = require("node:assert/strict");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { buildSync } = require("esbuild");

const root = path.resolve(__dirname, "..");
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-marketing-promo-"));
const bundledPath = path.join(temporaryDirectory, "marketingPromos.cjs");

async function main() {
try {
  buildSync({
    entryPoints: [path.join(root, "convex/lib/marketingPromos.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundledPath,
    logLevel: "silent",
  });

  const helperModule = new Module(bundledPath, module);
  helperModule.filename = bundledPath;
  helperModule.paths = Module._nodeModulePaths(temporaryDirectory);
  helperModule._compile(fs.readFileSync(bundledPath, "utf8"), bundledPath);
  const {
    marketingPromoCredentialsMatch,
    normalizeMarketingPromoCreate,
    toMarketingPromoOffer,
  } = helperModule.exports;

  const input = {
    projectId: "marketing-project-123",
    campaignId: "SPRING20",
    campaignName: "Spring camera hire",
    code: "SPRING20",
    type: "percent",
    value: 20,
    minSubtotal: 80,
    expiry: Date.now() + 86_400_000,
    onceOnly: true,
    tags: [" Instagram ", "launch", "instagram"],
    offerSlug: "spring-camera-hire-spring20",
  };

  const normalized = normalizeMarketingPromoCreate(input);
  assert.equal(normalized.code, "spring20");
  assert.equal(normalized.campaignId, "spring20");
  assert.deepEqual(normalized.tags, ["instagram", "launch"]);
  assert.equal(normalized.onceOnly, true);
  assert.throws(() => normalizeMarketingPromoCreate({ ...input, value: 51 }), /50%/);
  assert.throws(() => normalizeMarketingPromoCreate({ ...input, code: "DBC-EXAMPLE" }), /reserved/);
  assert.throws(() => normalizeMarketingPromoCreate({ ...input, unexpected: true }), /Unrecognized key/);

  const secret = "media_engine_test_secret_0123456789abcdef";
  assert.equal(marketingPromoCredentialsMatch({
    token: secret,
    projectId: input.projectId,
    expectedToken: secret,
    expectedProjectId: input.projectId,
  }), true);
  assert.equal(marketingPromoCredentialsMatch({
    token: secret,
    projectId: "another-project",
    expectedToken: secret,
    expectedProjectId: input.projectId,
  }), false);
  assert.equal(marketingPromoCredentialsMatch({
    token: "short",
    projectId: input.projectId,
    expectedToken: secret,
    expectedProjectId: input.projectId,
  }), false);

  const listedOffer = toMarketingPromoOffer({
    code: "spring20",
    type: "percent",
    value: 20,
    minSubtotal: 80,
    expiry: input.expiry,
    onceOnly: true,
    active: false,
    usedCount: 3,
    marketingCampaignId: "spring20",
    marketingCampaignName: "Spring camera hire",
    marketingTags: ["instagram", "launch"],
    marketingOfferSlug: input.offerSlug,
  });
  assert.equal(listedOffer.active, false);
  assert.equal(listedOffer.redemptionCount, 3);
  assert.equal(listedOffer.redemptionCountCapped, false);
  assert.equal(listedOffer.offerSlug, input.offerSlug);

  const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
  const promo = load("convex/promo.ts");
  const checkout = load("convex/checkout.ts");
  const catalog = load("convex/catalog.ts");
  const envKeys = ["MEDIA_ENGINE_PROMO_TOKEN", "MEDIA_ENGINE_PROMO_PROJECT_ID"];
  const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const serviceToken = "media_engine_local_promo_test_token_0123456789abcdef";
  const scopedProjectId = input.projectId;
  process.env.MEDIA_ENGINE_PROMO_TOKEN = serviceToken;
  process.env.MEDIA_ENGINE_PROMO_PROJECT_ID = scopedProjectId;

  try {
    const ctx = { db };
    const createArgs = {
      ...input,
      token: serviceToken,
      projectId: scopedProjectId,
    };
    const created = await promo.marketingCreate.handler(ctx, createArgs);
    assert.equal(created.created, true);
    assert.equal(created.offer.active, false, "new marketing offers stay inactive until explicitly enabled");
    const { GAFFER_PRICE_CODE } = load("convex/lib/gafferDiscount.ts");
    const { FIRST_ORDER_VOUCHER_CODE } = load("convex/lib/firstOrderVoucher.ts");
    const { CHECKOUT_RECOVERY_CODE } = load("shared/checkoutRecovery.ts");
    for (const reserved of [GAFFER_PRICE_CODE, FIRST_ORDER_VOUCHER_CODE, CHECKOUT_RECOVERY_CODE]) {
      await assert.rejects(promo.marketingCreate.handler(ctx, { ...createArgs, code: reserved, offerSlug: `reserved-${reserved.toLowerCase()}` }), /reserved code/i);
    }
    assert.equal(
      await promo.marketingOfferBySlug.handler(ctx, { slug: input.offerSlug }),
      null,
      "inactive offers must not appear on their public offer page",
    );
    await assert.rejects(
      promo.marketingList.handler(ctx, { token: serviceToken, projectId: "another-project" }),
      /unauthorized/,
      "the service token must remain scoped to its configured project",
    );
    const duplicate = await promo.marketingCreate.handler(ctx, createArgs);
    assert.equal(duplicate.created, true);
    assert.equal(duplicate.idempotent, true, "retrying creation must not duplicate a campaign code");

    const setActive = await promo.marketingSetActive.handler(ctx, {
      token: serviceToken,
      projectId: scopedProjectId,
      code: input.code,
      active: true,
    });
    assert.equal(setActive.updated, true);
    const publicOffer = await promo.marketingOfferBySlug.handler(ctx, { slug: input.offerSlug });
    assert.equal(publicOffer.code, "spring20");
    assert.equal(publicOffer.campaignName, input.campaignName);
    assert.equal(publicOffer.onceOnly, true);
    assert.deepEqual(
      Object.keys(publicOffer).sort(),
      ["campaignName", "code", "type", "value", "minSubtotal", "expiry", "onceOnly"].sort(),
      "public offer pages must not expose internal campaign, project, tag, or redemption metadata",
    );

    const validationArgs = {
      code: input.code,
      eligibleSubtotal: 100,
      rentalSubtotal: 100,
      email: "campaign@example.invalid",
    };
    const validation = await promo.validate.handler(ctx, validationArgs);
    assert.equal(validation.valid, true);
    assert.equal(validation.discount, 20);
    const underMinimum = await promo.validate.handler(ctx, {
      ...validationArgs,
      eligibleSubtotal: 50,
      rentalSubtotal: 50,
    });
    assert.equal(underMinimum.valid, false);
    assert.match(underMinimum.reason, /min spend/i);

    const camera = put("listings", {
      active: true,
      title: "Marketing price-check camera",
      pricing: { daily: 200 },
      depositAmount: 2000,
      quietDeal: 0,
      itemType: "camera",
    });
    const pricingContext = {
      db,
      scheduler: { runAfter: async () => {} },
      runQuery: async (reference, args) => {
        if (reference === "settings.get") return { rentalCheckoutEnabled: true };
        if (reference === "accounts._byEmail" || reference === "accounts._byToken") return null;
        if (reference === "catalog.repriceLines") return catalog.repriceLines.handler({ db }, args);
        if (reference === "promo.validate") return promo.validate.handler({ db }, args);
        if (reference === "bookings.availableCheckoutCredit") return 0;
        throw new Error(`Unexpected pricing query: ${reference}`);
      },
      runAction: async (reference) => {
        throw new Error(`Unexpected pricing action: ${reference}`);
      },
    };
    const quote = await checkout.priceQuote.handler(pricingContext, {
      items: [{
        listingId: camera._id,
        title: camera.title,
        start: Date.UTC(2027, 0, 4),
        end: Date.UTC(2027, 0, 5),
        qty: 1,
        total: 1,
        deposit: 1,
      }],
      customerEmail: validationArgs.email,
      fulfilment: "pickup",
      promoCode: input.code,
    });
    assert.ok(quote.subtotal >= input.minSubtotal, "the server must reprice an eligible rental basket");
    assert.equal(quote.benefitKind, "promo");
    assert.equal(quote.reductionLabel, "SPRING20");
    assert.equal(quote.totalReduction, Math.round(quote.subtotal * input.value) / 100);

    put("promo_redemptions", {
      code: "spring20",
      email: validationArgs.email,
      at: Date.now(),
    });
    const alreadyUsed = await promo.validate.handler(ctx, validationArgs);
    assert.equal(alreadyUsed.valid, false, "once-only offers must reject a prior redemption by this email");
    const afterRedemptionQuote = await checkout.priceQuote.handler(pricingContext, {
      items: [{
        listingId: camera._id,
        title: camera.title,
        start: Date.UTC(2027, 0, 4),
        end: Date.UTC(2027, 0, 5),
        qty: 1,
        total: 1,
        deposit: 1,
      }],
      customerEmail: validationArgs.email,
      fulfilment: "pickup",
      promoCode: input.code,
    });
    assert.notEqual(afterRedemptionQuote.reductionLabel, "SPRING20");
    assert.equal(afterRedemptionQuote.totalReduction, 0);

    const stored = (await promo.marketingList.handler(ctx, {
      token: serviceToken,
      projectId: scopedProjectId,
    })).find((offer) => offer.code === "spring20");
    assert.deepEqual(stored.tags, ["instagram", "launch"]);
    assert.equal(stored.redemptionCount, 0, "unreconciled redemptions must not be invented from promo-code use");
    const expiryRow = db.query("promo_codes").withIndex("by_code", (q) => q.eq("code", "spring20"));
    const savedPromo = await expiryRow.first();
    assert.ok(savedPromo);

    // Run the real paid-confirmation handler with unrelated integrations stubbed.
    // This exercises the point where a successful payment becomes campaign attribution,
    // while avoiding Stripe, rental inventory, notifications, and live Convex.
    setMock("./lib/checkoutRecovery", {
      stopMatchingRecovery: async () => {},
      linkMatchingRecovery: async () => {},
    });
    setMock("./accountClaims", { ensurePaidBookingAccount: async () => {} });
    setMock("./lib/stockWindows", {
      stockTimePrecision: async () => "day",
      stockWindow: () => ({}),
    });
    setMock("./lib/rentalAccount", { accountForRental: async () => null });
    setMock("./lib/adminPush", { queueOwnerNotification: async () => {} });
    setMock("./lib/rentalEmailQueue", { queueRentalEmail: async () => {} });
    setMock("./lib/rmv2SyncQueue", { queueRmv2Sync: async () => {} });
    const bookings = load("convex/bookings.ts");
    const paidAccount = put("accounts", {
      email: "paid@example.invalid",
      firstRentalPaidAt: Date.now(),
    });
    const paidBooking = put("bookings", {
      status: "pending_payment",
      guestEmail: paidAccount.email,
      accountId: paidAccount._id,
      lineItems: [],
      promoCode: "spring20",
      discount: 20,
      subtotal: 100,
      depositAmount: 0,
      total: 80,
    });
    const confirmationContext = {
      db,
      scheduler: { runAfter: async () => {} },
    };
    const confirmationArgs = {
      bookingId: paidBooking._id,
      paymentIntentId: "pi_local_marketing_promo_test",
    };
    const confirmed = await bookings.confirm.handler(confirmationContext, confirmationArgs);
    assert.equal(confirmed.already, false);
    const paidRedemptions = await db.query("promo_redemptions")
      .withIndex("by_email", (q) => q.eq("email", paidAccount.email))
      .collect();
    assert.equal(paidRedemptions.length, 1);
    assert.equal(paidRedemptions[0].code, "spring20");
    assert.equal((await db.get(savedPromo._id)).usedCount, 1);

    const duplicateConfirmation = await bookings.confirm.handler(confirmationContext, confirmationArgs);
    assert.equal(duplicateConfirmation.already, true);
    const afterRetryRedemptions = await db.query("promo_redemptions")
      .withIndex("by_email", (q) => q.eq("email", paidAccount.email))
      .collect();
    assert.equal(afterRetryRedemptions.length, 1, "a repeated paid event must not double-count the redemption");
    assert.equal((await db.get(savedPromo._id)).usedCount, 1);

    await db.patch(savedPromo._id, { expiry: Date.now() - 1_000 });
    assert.equal(
      await promo.marketingOfferBySlug.handler(ctx, { slug: input.offerSlug }),
      null,
      "expired offers must disappear from their public offer page",
    );
  } finally {
    for (const key of envKeys) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  }

  process.stdout.write("Marketing promo bridge and product price-quote integration checks passed.\n");
} finally {
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
