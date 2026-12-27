const assert = require('node:assert/strict');
const {load, setMock} = require('./lib/rentalTestHarness.cjs');
const checked = [];
setMock('./bookingComponentAllocation', { storedBookingAllocation: async (_ctx, line) => {
  checked.push(line.name);
  if (line.invalid) throw Error('Booking component allocation needs review.');
  return line.allocation;
} });
const {assertComponentReplacementExtensionPricing} = load('convex/lib/componentReplacementPolicy.ts');
(async () => {
  const booking = {_id:'booking', lineItems:[{name:'camera'}, {name:'kit', allocation:{}}]};
  await assertComponentReplacementExtensionPricing({}, booking, [0]);
  assert.deepEqual(checked, ['camera', 'kit'], 'Unselected allocations remain validated');
  await assert.rejects(assertComponentReplacementExtensionPricing({}, booking, [1]), /no approved extension rate/i);
  await assert.rejects(assertComponentReplacementExtensionPricing({}, booking), /no approved extension rate/i);
  await assert.rejects(assertComponentReplacementExtensionPricing({}, {...booking, lineItems:[booking.lineItems[0], {name:'kit', invalid:true}]}, [0]), /allocation needs review/i);
  await assertComponentReplacementExtensionPricing({}, {...booking, lineItems:[booking.lineItems[0], {name:'kit', allocation:{extensionAdjustmentPence:Array(30).fill(0)}}]}, [1]);
  const line = {name:'kit', listingId:'kit-1', qty:1, physicalAllocation:{id:'allocation-1', substitution:{originalName:'Old lens',replacementName:'New lens'}}, allocation:{extensionAdjustmentPence:Array(30).fill(0)}};
  const unsigned = {_id:'booking', lineItems:[line]};
  await assert.rejects(assertComponentReplacementExtensionPricing({}, unsigned, [0]), /substitution agreement/i, 'Unsigned substitutions cannot be extended');
  const legal = load('src/lib/legal.ts');
  const agreements = load('shared/rentalAgreement.ts');
  const policy = load('shared/rentalSecurity.ts').SECURITY_POLICY_VERSION;
  const signed = agreements.snapshotAgreement({customerName:'Test Renter',customerEmail:'renter@example.invalid',billingAddress:'Test address',agreementName:'Test Renter',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,agreementDocs:legal.agreementsForSecurityPolicy(policy,false).map(({kind,version})=>({kind,version})),securityPolicyVersion:policy,cancellationProtectionEnabled:false,fulfilment:'pickup',pickupTime:'10:00',returnTime:'17:00',lineItems:[line],subtotal:20,depositAmount:0,deliveryFee:0,currency:'GBP'}, 100, 20, 0);
  await assertComponentReplacementExtensionPricing({}, {...unsigned,agreementSnapshot:signed}, [0]);
  const modified = {...line,physicalAllocation:{...line.physicalAllocation,substitution:{...line.physicalAllocation.substitution,replacementName:'Another lens'}}};
  await assert.rejects(assertComponentReplacementExtensionPricing({}, {...unsigned,lineItems:[modified],agreementSnapshot:signed}, [0]), /substitution agreement/i, 'Changed substitution cannot reuse signed evidence');
  console.log('PASS selected extension pricing: unrelated lines remain extendable; all allocations remain validated');
})().catch(error => {console.error(error); process.exitCode = 1;});
