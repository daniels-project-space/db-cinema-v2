const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { refreshMissingCartValue } = load('src/lib/cartListingRefresh.ts');
const line = { listingId:'camera', key:'camera|day', start:'2026-12-01', end:'2026-12-02', title:'Camera' };
assert.deepEqual(refreshMissingCartValue(line,{_id:'camera',bookable:true,depositAmount:1200}),{...line,deposit:1200});
assert.equal(line.deposit,undefined,'the saved basket is not mutated');
for(const listing of [undefined,{_id:'other',bookable:true,depositAmount:1200},{_id:'camera',bookable:false,depositAmount:1200},{_id:'camera',bookable:true,depositAmount:0},{_id:'camera',bookable:true,depositAmount:NaN}])
 assert.equal(refreshMissingCartValue(line,listing),line,'unknown or non-bookable values remain unresolved');
const existing={...line,deposit:400};assert.equal(refreshMissingCartValue(existing,{_id:'camera',bookable:true,depositAmount:1200}),existing,'a valid existing value is not silently rewritten');
console.log('PASS missing cart value: live matching bookable catalogue repair, no mutation or guessed values.');
