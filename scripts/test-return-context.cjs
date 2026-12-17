const assert=require('node:assert/strict');const {load,db,put}=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='isolated-context-admin';const {context}=load('convex/returnInspections.ts');
(async()=>{const b=put('bookings',{status:'active',guestName:'Test account',lineItems:[{title:'Camera',qty:2}],depositAmount:40,depositHoldAmount:80,returnStatementEmailStatus:'failed',lateFeeReceiptEmailStatus:'sent',paymentIntentId:'secret-payment-id',depositHoldIntentId:'secret-hold-id'});
await assert.rejects(()=>context.handler({db},{token:'wrong',bookingId:b._id}),/unauthorized/);const data=await context.handler({db},{token:process.env.ADMIN_TOKEN,bookingId:b._id});assert.equal(data.items.length,2);assert.equal(data.depositAmount,40);assert.equal(data.depositHoldAmount,80);assert.equal(data.returnDecision,null);assert.equal(data.status,'active');assert.equal(data.settlementEmailStatus,'failed');assert(!JSON.stringify(data).includes('secret-payment-id'));assert(!JSON.stringify(data).includes('secret-hold-id'));
const due=Date.UTC(2026,0,1),returned=Date.parse('2026-01-02T12:00:00Z');b.lineItems=[{title:'Camera',qty:2,start:due,end:due,dailyRate:10}];b.returnTime='10:00';const ambiguous=await context.handler({db},{token:process.env.ADMIN_TOKEN,bookingId:b._id,actualReturnedAt:returned});assert.equal(ambiguous.lateRateNeedsReview,true);assert.equal(ambiguous.lateQuote,null,'unproven legacy amount must not appear as a quote');b.returnDecision={actualReturnedAt:returned};const frozen=await context.handler({db},{token:process.env.ADMIN_TOKEN,bookingId:b._id});assert.equal(frozen.lateRateNeedsReview,true);assert.equal(frozen.lateQuote,null,'a saved decision does not establish rate provenance');assert.equal(frozen.returnDecision.actualReturnedAt,returned,'the original decision remains intact');console.log('PASS authorised cross-app return context protects ambiguous rates and excludes Stripe identifiers');})().catch(e=>{console.error(e);process.exitCode=1});

const { details } = load('convex/rentalOperations.ts');
const { adminList } = load('convex/bookings.ts');

(async () => {
  const listing = put('listings', { title: 'Camera' });
  const now = Date.now();
  const start = now - 86_400_000;
  const token = process.env.ADMIN_TOKEN;
  const cases = [
    { description: 'active rental with a stored statement', status: 'active', issuedAt: start },
    { description: 'returned rental with no statement', status: 'returned' },
    { description: 'returned rental with a zero timestamp', status: 'returned', issuedAt: 0 },
    { description: 'returned rental with a non-integer timestamp', status: 'returned', issuedAt: start + 0.5 },
    { description: 'returned rental with a future timestamp', status: 'returned', issuedAt: now + 86_400_000 },
    { description: 'returned rental with an issued statement', status: 'returned', issuedAt: start, ready: true },
  ];
  const bookings = cases.map(test => {
    const returnStatement = test.issuedAt === undefined ? undefined : { issuedAt: test.issuedAt };
    return put('bookings', {
      status: test.status,
      lineItems: [{ listingId: listing._id, title: 'Camera', qty: 1, start, end: start, dailyRate: 10 }],
      subtotal: 10,
      total: 10,
      returnDecision: { actualReturnedAt: start },
      returnStatement,
      returnStatementEmailStatus: 'failed',
    });
  });
  const list = await adminList.handler({ db }, { token });
  assert.equal(list.authorized, true);
  for (const [index, test] of cases.entries()) {
    const booking = bookings[index];
    const args = { token, bookingId: booking._id };
    const storedStatement = booking.returnStatement;
    const expected = test.ready ? storedStatement : null;
    const inspection = await context.handler({ db }, args);
    const rental = await details.handler({ db }, args);
    const row = list.items.find(item => item._id === booking._id);
    for (const [name, projection] of [['inspection', inspection], ['rental tools', rental], ['admin list', row]]) {
      assert.deepEqual(projection.returnStatement, expected, `${name}: ${test.description}`);
      assert.deepEqual(projection.returnDecision, booking.returnDecision);
    }
    assert.equal(row.hasReturnStatement, !!test.ready);
    assert.equal(rental.returnStatementStored, !!storedStatement);
    assert.equal(inspection.settlementEmailStatus, 'failed');
    assert.equal(rental.returnStatementEmailStatus, 'failed');
    assert.equal(booking.returnStatement, storedStatement);
  }
  console.log('PASS admin return projections show only issued records and preserve settlement data');
})().catch(error => { console.error(error); process.exitCode = 1; });
