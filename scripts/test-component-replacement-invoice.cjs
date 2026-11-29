const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { rentalBillingLines } = load('convex/lib/rentalBillingLines.ts');
const line = { title:'Camera kit', start:1, end:2, qty:1, lineTotal:120 };
const substitution = { originalName:'16–35mm lens', replacementName:'24–70mm lens', priceAdjustmentPence:500, weightGrams:800 };
const booking = { lineItems:[{...line, physicalAllocation:{version:'component-allocation-v1',id:'quote-1',replacementValuePence:100000,components:[{inventoryUnitId:'unit-1',qty:1}],substitution}}] };
assert.deepEqual(rentalBillingLines({lineItems:[line]}),[line],'Legacy invoice lines do not change');
assert.deepEqual(rentalBillingLines(booking),[{...line,title:'Camera kit (24–70mm lens instead of 16–35mm lens; +£5.00 included)'}],'Invoice shows the substitution and included difference without an additional charge');
for (const [amount, expected] of [[0,'Camera kit (24–70mm lens instead of 16–35mm lens)'],[-125,'Camera kit (24–70mm lens instead of 16–35mm lens; −£1.25 included)']]) {
 const changed = structuredClone(booking); changed.lineItems[0].physicalAllocation.substitution.priceAdjustmentPence=amount;
 assert.equal(rentalBillingLines(changed)[0].title, expected);
 assert.equal(rentalBillingLines(changed)[0].lineTotal,120,'The disclosure never changes the agreed charge');
}
assert.equal(booking.lineItems[0].title,'Camera kit','Invoice projection does not mutate the signed booking');
assert.throws(()=>rentalBillingLines({lineItems:[{...line,physicalAllocation:{...booking.lineItems[0].physicalAllocation,substitution:{...substitution,replacementName:''}}}]}),/substitution.*review/i,'Malformed retained evidence cannot silently produce a misleading invoice');
assert.throws(()=>rentalBillingLines({lineItems:[{...line,physicalAllocation:{...booking.lineItems[0].physicalAllocation,substitution:{...substitution,priceAdjustmentPence:0.5}}}]}),/substitution.*review/i,'A fractional-penny adjustment cannot be presented as an agreed amount');
console.log('PASS component replacement invoice: retained substitution, unchanged totals and fail-closed malformed metadata');
