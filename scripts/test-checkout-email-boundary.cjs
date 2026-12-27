const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');

setMock('../shared/rentalAgreementRelease', { RENTAL_DRAFT_RELEASE_READY: true });
setMock('./lib/rentalSwapAuthority', { checkoutStockAuthorityAvailable: () => true, swapAuthorityAvailable: () => true });
Object.assign(process.env, { RENTAL_CHECKOUT_ENABLED: 'true', DIDIT_API_KEY: 'fixture', DIDIT_WORKFLOW_ID: 'fixture', DIDIT_WEBHOOK_SECRET: 'fixture', DIDIT_APPLICATION_ID: 'fixture', DIDIT_ENVIRONMENT: 'sandbox', STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'fixture', STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: 'pmc_fixture', INVOICE_SECRET: 'fixture', APP_URL: 'https://rental.fixture.invalid', BUSINESS_LEGAL_NAME: 'DB Cinema Rentals Ltd', BUSINESS_INVOICE_ADDRESS: 'London', RESEND_API_KEY: 'fixture', RESEND_FROM: 'DB Cinema Rentals <bookings@dbcinemarentals.com>', INBOUND_REPLY_ADDRESS: "gaffer@example.invalid" });
const checkout = load('convex/checkout.ts');
const { checkoutBillingAddress } = load('src/lib/billingAddress.ts');
const { billingAddressContainsPostcode, isCheckoutBillingPostcode } = load('shared/checkoutBillingPostcode.ts');
const context = {
  runQuery: async ref => { if (ref === 'settings.get') return { acceptingOrders: true }; if (ref === 'bookings.checkoutAttempt') return null; throw Error(`Unexpected query ${ref}`); },
  runMutation: async () => { throw Error('No mutation should run for an invalid email'); },
  runAction: async () => { throw Error('No action should run for an invalid email'); },
};
const base = {
  items: [{ listingId: 'fixture', title: 'Camera', start: 1900000000000, end: 1900086400000, qty: 1, total: 100, deposit: 50 }],
  customer: { name: 'Fixture Renter', phone: '+44 7700 900123', billingAddress: '123 Fixture Street, SW1A 1AA', billingPostcode: 'SW1A 1AA', email: '' },
  fulfilment: 'pickup', pickupTime: '10:00', returnTime: '18:00',
  agreement: { name: 'Fixture Renter', requestId: 'email-boundary-fixture-000001', securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: load('src/lib/legal.ts').agreementsForSecurityPolicy(load('shared/rentalSecurity.ts').currentRentalSecurityPolicy(process.env), false).map(({kind, version}) => ({kind, version})) },
};

(async () => {
  for (const gmailReady of [false, true]) for (const resendReady of [false, true]) for (const privateVerificationEnabled of [false, true]) {
    const readiness = checkout.checkoutMailTransportReadiness({ gmailReady, resendReady, privateVerificationEnabled });
    assert.equal(readiness.confirmation, gmailReady || resendReady, 'Confirmation needs its selected sender');
    assert.equal(readiness.paidVerification, privateVerificationEnabled ? gmailReady : (gmailReady || resendReady), 'Paid verification can use either approved sender unless its private mode is Gmail-only');
  }
  for (const postcode of ['SW1A 1AA', '75001', 'A1A 1A1', '１２３-４５６７'])
    assert.equal(isCheckoutBillingPostcode(postcode), true, `Accept real international postal-code formats: ${postcode}`);
  for (const postcode of ['--', '.!', 'A-', '75\u000001', 'SW1A\u200b1AA'])
    assert.equal(isCheckoutBillingPostcode(postcode), false, `Reject invalid postal code: ${JSON.stringify(postcode)}`);
  assert.equal(billingAddressContainsPostcode('123 Fixture Street, 75001, Paris', '75001'), true, 'International postcodes in a separate address field remain valid');
  assert.equal(billingAddressContainsPostcode('123 Fixture Street SW1A 1AA London', 'sw1a1aa'), true, 'UK postcode remains valid within an address line');
  assert.equal(billingAddressContainsPostcode('123 Fixture Street, 750012, Paris', '75001'), false, 'A partial international postcode is not accepted');
  assert.equal(checkoutBillingAddress('123 Fixture Street, SW1A 1AA, EC1A 1BB', 'SW1A 1AA').conflict, true, 'Details step rejects multiple different postcodes just like checkout');
  assert.equal(checkoutBillingAddress('123 Fixture Street, SW1A 1AA, SW1A1AA', 'SW1A 1AA').conflict, false, 'Repeating the same postcode in another format is allowed');
  assert.equal(checkoutBillingAddress('123 Fixture Street', 'SW1A 1AA').address, '123 Fixture Street, SW1A 1AA', 'The postcode is still appended when missing');
  assert.equal(checkoutBillingAddress('123 Rue Fixture, 75001, Paris', '75001').address, '123 Rue Fixture, 75001, Paris', 'An international postal code already in an address component is not duplicated');
  assert.equal(checkoutBillingAddress('123 Rue Fixture, 750012, Paris', '75001').address, '123 Rue Fixture, 750012, Paris, 75001', 'A partial postal code is not mistaken for the complete code');
  for (const [billingPostcode,billingAddress] of [['', '123 Fixture Street'], ['1', '123 Fixture Street, 1'], ['--', '123 Fixture Street, --'], ['75\u000001', '123 Fixture Street, 75\u000001'], ['x'.repeat(41), '123 Fixture Street, ' + 'x'.repeat(41)], ['SW1A 1AA', '123 Fixture Street, EC1A 1BB'], ['SW1A 1AA', '123 Fixture Street, SW1A 1AA, EC1A 1BB'], ['AB', '123 Abbey Street, London']])
    await assert.rejects(checkout.start.handler(context, { ...base, customer: { ...base.customer, email:'renter@example.com', billingPostcode, billingAddress } }), /billing postcode/i, 'New checkout cannot bypass required or matching postcode');
  for (const postcodeOnly of ['SW1A 1AA, SW1A1AA', 'SW1A 1AA / SW1A1AA'])
    await assert.rejects(checkout.start.handler(context, { ...base, customer: { ...base.customer, email: 'renter@example.com', billingAddress: postcodeOnly } }), /full billing address/i);
  for (const email of ['', 'before renter@example.com', 'renter@example.com after', 'first@example.com,second@example.com', 'a'.repeat(250) + '@example.com']) {
    await assert.rejects(checkout.start.handler(context, { ...base, customer: { ...base.customer, email } }), /valid email/i, `Reject ${JSON.stringify(email)} before checkout side effects`);
  }
  for (const email of ['renter@example.com', '  Film.Maker+kit@example.co.uk  ']) {
    await assert.rejects(checkout.start.handler(context, { ...base, customer: { ...base.customer, email } }), error => error?.data?.code === 'STOCK_CHECK_UNAVAILABLE', `Valid address ${JSON.stringify(email)} reaches the stock check`);
  }
  console.log('PASS checkout rejects malformed customer email before any provider or booking operation');
})().catch(error => { console.error(error); process.exitCode = 1; });
